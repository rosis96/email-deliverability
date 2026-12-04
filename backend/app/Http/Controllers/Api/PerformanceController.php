<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\InfrastructurePlan;
use App\Models\IntegrationConnection;
use App\Models\Workspace;
use App\Models\WorkspaceTarget;
use App\Services\AuditLogger;
use App\Services\Integrations\CampaignPerformanceService;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * Campaigns & performance (merged from Campaign OS):
 *   - live campaign analytics from Instantly for a date range
 *   - the workspace's monthly meeting commitment + meetings delivered
 * Health and projections are computed client-side from these, like the
 * infrastructure planner, so thresholds and maths live in one place.
 */
class PerformanceController extends Controller
{
    public function __construct(
        private CampaignPerformanceService $service,
        private AuditLogger $audit,
    ) {}

    public function performance(Request $request, Workspace $workspace): JsonResponse
    {
        $data = $request->validate([
            'start' => ['nullable', 'date_format:Y-m-d'],
            'end' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:start'],
        ]);
        $today = CarbonImmutable::today();
        $start = $data['start'] ?? $today->startOfMonth()->toDateString();
        $end = $data['end'] ?? $today->toDateString();
        if (CarbonImmutable::parse($start)->diffInDays(CarbonImmutable::parse($end)) > 366) {
            return response()->json(['message' => 'Pick a range of one year or less.'], 422);
        }

        try {
            return response()->json(['data' => $this->service->performance($workspace, $start, $end, $request->boolean('refresh'))]);
        } catch (Throwable $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    /**
     * All Instantly-connected workspaces for the current month in one call:
     * target + meetings, the saved forecast plan, and month-to-date Instantly
     * totals. Replaces Campaign OS's master dashboard. One workspace failing
     * (bad key, Instantly down) only blanks that row.
     */
    public function overview(Request $request): JsonResponse
    {
        $today = CarbonImmutable::today();
        $period = $today->format('Y-m');
        $start = $today->startOfMonth()->toDateString();
        $end = $today->toDateString();

        $connections = IntegrationConnection::with('workspace')
            ->where('provider', 'instantly')->whereNotNull('workspace_id')->get()
            ->filter(fn (IntegrationConnection $c) => filled($c->credentials) && $c->workspace);
        $ids = $connections->pluck('workspace_id')->all();
        $targets = WorkspaceTarget::with('updater:id,name')->where('period', $period)
            ->whereIn('workspace_id', $ids)->get()->keyBy('workspace_id');
        $plans = InfrastructurePlan::whereIn('workspace_id', $ids)->get()->keyBy('workspace_id');

        $rows = $connections->map(function (IntegrationConnection $c) use ($targets, $plans, $start, $end, $period, $request) {
            $ws = $c->workspace;
            $totals = null;
            $error = null;
            try {
                $totals = $this->totals($this->service->performance($ws, $start, $end, $request->boolean('refresh'))['campaigns']);
            } catch (Throwable $e) {
                $error = $e->getMessage();
            }

            return [
                'workspace_id' => $ws->id,
                'name' => $ws->name,
                'code' => $ws->code,
                'target' => WorkspaceTarget::present($targets->get($ws->id), $period),
                'plan' => $plans->get($ws->id)?->inputs,
                'totals' => $totals,
                'error' => $error,
            ];
        })->sortBy('name')->values();

        return response()->json(['data' => [
            'period' => $period,
            'start' => $start,
            'end' => $end,
            'workspaces' => $rows,
            'fetched_at' => now()->toIso8601String(),
        ]]);
    }

    /** Σ of each count across campaigns (rates are derived client-side from these sums). */
    private function totals(array $campaigns): array
    {
        $sum = fn (string $k) => array_sum(array_map(fn ($c) => (int) ($c[$k] ?? 0), $campaigns));

        return [
            'campaigns' => count($campaigns),
            'sending' => count(array_filter($campaigns, fn ($c) => $c['sending'])),
            'sent' => $sum('sent'),
            'contacted' => $sum('contacted'),
            'new_contacted' => $sum('new_contacted'),
            'replies' => $sum('replies'),
            'bounced' => $sum('bounced'),
            'opportunities' => $sum('opportunities'),
        ];
    }

    public function target(Request $request, Workspace $workspace): JsonResponse
    {
        $period = $this->period($request);
        $t = WorkspaceTarget::with('updater:id,name')
            ->where('workspace_id', $workspace->id)->where('period', $period)->first();

        return response()->json(['data' => WorkspaceTarget::present($t, $period)]);
    }

    public function saveTarget(Request $request, Workspace $workspace): JsonResponse
    {
        $data = $request->validate([
            'period' => ['required', 'regex:/^\d{4}-(0[1-9]|1[0-2])$/'],
            'meeting_commitment' => ['required', 'integer', 'min:0', 'max:100000'],
            'commitment_type' => ['required', Rule::in(WorkspaceTarget::TYPES)],
            'booked_to_date' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'attended_to_date' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'qualified_to_date' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);
        // Each stage is a subset of the one before (checked only when both are reported).
        $order = [['attended_to_date', 'booked_to_date', 'Attended cannot be more than booked.'], ['qualified_to_date', 'attended_to_date', 'Qualified cannot be more than attended.']];
        foreach ($order as [$a, $b, $msg]) {
            if (isset($data[$a], $data[$b]) && $data[$a] > $data[$b]) {
                throw ValidationException::withMessages([$a => $msg]);
            }
        }

        $fields = ['meeting_commitment', 'commitment_type', 'booked_to_date', 'attended_to_date', 'qualified_to_date', 'notes'];
        $t = WorkspaceTarget::firstOrNew(['workspace_id' => $workspace->id, 'period' => $data['period']]);
        $before = $t->exists ? $t->only($fields) : null;
        $t->fill([
            'meeting_commitment' => $data['meeting_commitment'],
            'commitment_type' => $data['commitment_type'],
            'booked_to_date' => $data['booked_to_date'] ?? null,
            'attended_to_date' => $data['attended_to_date'] ?? null,
            'qualified_to_date' => $data['qualified_to_date'] ?? null,
            'notes' => $data['notes'] ?? null,
            'updated_by' => $request->user()?->id,
        ])->save();

        $this->audit->log('workspace.target.updated', $t, ['before' => $before, 'after' => ['period' => $t->period] + $t->only($fields)]);
        $t->load('updater:id,name');

        return response()->json([
            'message' => "Target saved for {$workspace->name}.",
            'data' => WorkspaceTarget::present($t, $data['period']),
        ]);
    }

    private function period(Request $request): string
    {
        $p = (string) $request->query('period', '');

        return preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $p) ? $p : CarbonImmutable::today()->format('Y-m');
    }
}
