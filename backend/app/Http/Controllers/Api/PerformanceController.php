<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Workspace;
use App\Models\WorkspaceTarget;
use App\Services\AuditLogger;
use App\Services\Integrations\CampaignPerformanceService;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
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

    public function target(Request $request, Workspace $workspace): JsonResponse
    {
        $period = $this->period($request);
        $t = WorkspaceTarget::with('updater:id,name')
            ->where('workspace_id', $workspace->id)->where('period', $period)->first();

        return response()->json(['data' => $this->present($t, $period)]);
    }

    public function saveTarget(Request $request, Workspace $workspace): JsonResponse
    {
        $data = $request->validate([
            'period' => ['required', 'regex:/^\d{4}-(0[1-9]|1[0-2])$/'],
            'meeting_commitment' => ['required', 'integer', 'min:0', 'max:100000'],
            'commitment_type' => ['required', Rule::in(WorkspaceTarget::TYPES)],
            'meetings_to_date' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);

        $t = WorkspaceTarget::firstOrNew(['workspace_id' => $workspace->id, 'period' => $data['period']]);
        $before = $t->exists ? $t->only(['meeting_commitment', 'commitment_type', 'meetings_to_date', 'notes']) : null;
        $t->fill([
            'meeting_commitment' => $data['meeting_commitment'],
            'commitment_type' => $data['commitment_type'],
            'meetings_to_date' => $data['meetings_to_date'] ?? null,
            'notes' => $data['notes'] ?? null,
            'updated_by' => $request->user()?->id,
        ])->save();

        $this->audit->log('workspace.target.updated', $t, ['before' => $before, 'after' => $t->only(['period', 'meeting_commitment', 'commitment_type', 'meetings_to_date', 'notes'])]);
        $t->load('updater:id,name');

        return response()->json([
            'message' => "Target saved for {$workspace->name}.",
            'data' => $this->present($t, $data['period']),
        ]);
    }

    private function period(Request $request): string
    {
        $p = (string) $request->query('period', '');

        return preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $p) ? $p : CarbonImmutable::today()->format('Y-m');
    }

    private function present(?WorkspaceTarget $t, string $period): array
    {
        return [
            'period' => $period,
            'meeting_commitment' => $t?->meeting_commitment,
            'commitment_type' => $t?->commitment_type ?? 'booked',
            'meetings_to_date' => $t?->meetings_to_date,
            'notes' => $t?->notes,
            'updated_at' => $t?->updated_at,
            'updated_by' => $t?->updater?->name,
        ];
    }
}
