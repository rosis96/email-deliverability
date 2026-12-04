<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Batch;
use App\Models\IntegrationConnection;
use App\Models\Workspace;
use App\Services\AuditLogger;
use App\Services\DashboardService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class WorkspaceController extends Controller
{
    private const STATUSES = ['active', 'expired', 'unverified'];

    public function __construct(private DashboardService $dashboard, private AuditLogger $audit) {}

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request);
        $w = Workspace::create($data + ['integration_status' => 'not_configured']);
        $this->audit->log('workspace.created', $w, ['after' => $w->only(['name', 'code', 'status', 'notes'])]);

        return response()->json(['message' => "Workspace {$w->name} created.", 'data' => $this->summary($w)], 201);
    }

    public function update(Request $request, Workspace $workspace): JsonResponse
    {
        $data = $this->validated($request, $workspace);
        $fields = ['name', 'code', 'status', 'counts_toward_totals', 'notes'];
        $before = $workspace->only($fields);
        $workspace->update($data);
        $this->audit->log('workspace.updated', $workspace, ['before' => $before, 'after' => $workspace->only($fields)]);

        return response()->json(['message' => "Workspace {$workspace->name} saved.", 'data' => $this->summary($workspace)]);
    }

    /**
     * Soft-deletes the workspace (its batches, plans and history stay in the
     * database) and removes its stored Instantly API key so nothing syncs or
     * reads from it again. Nothing is deleted in Instantly itself. The code is
     * freed so a new workspace can reuse it.
     */
    public function destroy(Workspace $workspace): JsonResponse
    {
        $name = $workspace->name;
        DB::transaction(function () use ($workspace) {
            $keys = IntegrationConnection::where('workspace_id', $workspace->id)->count();
            IntegrationConnection::where('workspace_id', $workspace->id)->delete();
            $this->audit->log('workspace.deleted', $workspace, ['name' => $workspace->name, 'code' => $workspace->code, 'api_keys_removed' => $keys]);
            $workspace->update(['code' => Str::limit($workspace->code, 100, '').'~deleted~'.Str::lower(Str::random(6))]);
            $workspace->delete();
        });

        return response()->json(['message' => "Workspace {$name} deleted."]);
    }

    private function validated(Request $request, ?Workspace $workspace = null): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['required', 'string', 'max:20', 'regex:/^[A-Za-z0-9_-]+$/', Rule::unique('workspaces', 'code')->ignore($workspace?->id)],
            'status' => ['required', Rule::in(self::STATUSES)],
            'notes' => ['nullable', 'string', 'max:2000'],
        ], ['code.regex' => 'Use letters, numbers, - or _ only.']);
        $data['code'] = strtoupper($data['code']);
        // Expired/unverified workspaces never count toward totals (unknown is not zero).
        $data['counts_toward_totals'] = $data['status'] === 'active';

        return $data;
    }

    public function index(): JsonResponse
    {
        $workspaces = Workspace::withCount('batches')->orderBy('name')->get();

        return response()->json([
            'data' => $workspaces->map(fn (Workspace $w) => $this->summary($w)),
        ]);
    }

    public function show(Workspace $workspace): JsonResponse
    {
        $batches = $workspace->batches()->with('workspace')->withCount('domains')->get();

        return response()->json([
            'workspace' => $this->summary($workspace),
            'batches' => $batches->map(fn (Batch $b) => $this->dashboard->batchRow($b))->values(),
            'placement_tests' => $workspace->placementTests()->orderByDesc('test_date')->get(),
        ]);
    }

    private function summary(Workspace $w): array
    {
        $counts = $w->counts_toward_totals
            ? [
                'total_accounts' => (int) $w->batches()->sum('actual_account_count'),
                'active_accounts' => (int) $w->batches()->sum('active_account_count'),
                'error_accounts' => (int) $w->batches()->sum('error_account_count'),
            ]
            : [
                // Never fabricate zero for expired/unverified workspaces.
                'total_accounts' => null,
                'active_accounts' => null,
                'error_accounts' => null,
            ];

        return [
            'id' => $w->id,
            'name' => $w->name,
            'code' => $w->code,
            'external_instantly_id' => $w->external_instantly_id,
            'status' => $w->status,
            'notes' => $w->notes,
            'has_instantly_key' => IntegrationConnection::where('provider', 'instantly')->where('workspace_id', $w->id)->whereNotNull('credentials')->exists(),
            'status_display' => $w->isExpired()
                ? ($w->status === 'expired' ? 'Not verified — expired plan blocks access' : 'Not verified')
                : ucfirst($w->status),
            'counts_toward_totals' => $w->counts_toward_totals,
            'integration_status' => $w->integration_status,
            'last_synced_at' => $w->last_synced_at,
            'batches_count' => $w->batches_count ?? $w->batches()->count(),
            'provider_distribution' => $w->batches()
                ->selectRaw('provider_type, count(*) as c')
                ->groupBy('provider_type')
                ->pluck('c', 'provider_type'),
        ] + $counts;
    }
}
