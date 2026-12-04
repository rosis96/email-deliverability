<?php

namespace Tests\Feature;

use App\Models\IntegrationConnection;
use App\Models\User;
use App\Models\Workspace;
use App\Models\WorkspaceTarget;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PerformanceTest extends TestCase
{
    use RefreshDatabase;

    private Workspace $ws;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
        $this->ws = Workspace::where('code', 'BS')->first();
        IntegrationConnection::updateOrCreate(
            ['provider' => 'instantly', 'workspace_id' => $this->ws->id],
            ['credentials' => 'test-key-1234567890', 'status' => 'connected'],
        );
    }

    public function test_performance_maps_campaign_and_daily_analytics(): void
    {
        Sanctum::actingAs(User::where('email', 'viewer@revcadence.local')->first());
        Http::fake([
            'api.instantly.ai/api/v2/campaigns/analytics/daily*' => Http::response([
                ['date' => '2026-12-02', 'sent' => 50, 'contacted' => 40, 'new_leads_contacted' => 20, 'unique_replies' => 2, 'unique_opportunities' => 1],
                ['date' => '2026-12-01', 'sent' => 100, 'contacted' => 80, 'new_leads_contacted' => 30, 'unique_replies' => 3, 'unique_opportunities' => 0],
            ]),
            'api.instantly.ai/api/v2/campaigns/analytics*' => Http::response([
                ['campaign_id' => 'C2', 'campaign_name' => 'Done', 'campaign_status' => 3, 'emails_sent_count' => 900, 'reply_count_unique' => 9],
                ['campaign_id' => 'C1', 'campaign_name' => 'Live', 'campaign_status' => 1, 'leads_count' => 500, 'contacted_count' => 120,
                    'new_leads_contacted_count' => 50, 'emails_sent_count' => 150, 'reply_count_unique' => 5, 'reply_count' => 7,
                    'bounced_count' => 2, 'total_opportunities' => 1],
            ]),
        ]);

        $res = $this->getJson("/api/instantly/workspaces/{$this->ws->id}/performance?start=2026-12-01&end=2026-12-03")
            ->assertOk()->json('data');

        // Sending campaigns sort first even with fewer sends.
        $this->assertSame(['C1', 'C2'], array_column($res['campaigns'], 'id'));
        $this->assertSame(5, $res['campaigns'][0]['replies']); // unique replies, not raw count
        $this->assertSame('Active', $res['campaigns'][0]['status_label']);
        $this->assertTrue($res['campaigns'][0]['sending']);
        $this->assertSame(['2026-12-01', '2026-12-02'], array_column($res['daily'], 'date'));
        $this->assertSame(2, $res['daily'][1]['replies']);
        Http::assertSent(fn ($r) => str_contains($r->url(), 'start_date=2026-12-01') && str_contains($r->url(), 'end_date=2026-12-03'));
    }

    public function test_performance_rejects_inverted_range(): void
    {
        Sanctum::actingAs(User::where('email', 'viewer@revcadence.local')->first());
        $this->getJson("/api/instantly/workspaces/{$this->ws->id}/performance?start=2026-12-05&end=2026-12-01")
            ->assertStatus(422);
    }

    public function test_target_save_is_audited_and_viewer_cannot_write(): void
    {
        Sanctum::actingAs(User::where('email', 'viewer@revcadence.local')->first());
        $this->putJson("/api/workspaces/{$this->ws->id}/target", [
            'period' => '2026-12', 'meeting_commitment' => 20, 'commitment_type' => 'booked',
        ])->assertForbidden();

        Sanctum::actingAs(User::where('email', 'operator@revcadence.local')->first());
        $this->getJson("/api/workspaces/{$this->ws->id}/target?period=2026-12")
            ->assertOk()->assertJsonPath('data.meeting_commitment', null);

        $this->putJson("/api/workspaces/{$this->ws->id}/target", [
            'period' => '2026-12', 'meeting_commitment' => 20, 'commitment_type' => 'qualified', 'meetings_to_date' => 6,
        ])->assertOk()->assertJsonPath('data.meetings_to_date', 6);

        // Saving again updates the same row rather than adding one.
        $this->putJson("/api/workspaces/{$this->ws->id}/target", [
            'period' => '2026-12', 'meeting_commitment' => 25, 'commitment_type' => 'qualified', 'meetings_to_date' => 7,
        ])->assertOk();

        $this->assertSame(1, WorkspaceTarget::where('workspace_id', $this->ws->id)->count());
        $this->getJson("/api/workspaces/{$this->ws->id}/target?period=2026-12")
            ->assertJsonPath('data.meeting_commitment', 25)
            ->assertJsonPath('data.commitment_type', 'qualified');
        $this->assertDatabaseHas('audit_logs', ['action' => 'workspace.target.updated']);
    }

    public function test_target_validates_period_and_type(): void
    {
        Sanctum::actingAs(User::where('email', 'operator@revcadence.local')->first());
        $this->putJson("/api/workspaces/{$this->ws->id}/target", [
            'period' => '2026-13', 'meeting_commitment' => 20, 'commitment_type' => 'maybe',
        ])->assertStatus(422)->assertJsonValidationErrors(['period', 'commitment_type']);
    }
}
