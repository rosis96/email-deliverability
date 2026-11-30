<?php

namespace Tests\Feature;

use App\Models\IntegrationConnection;
use App\Models\MailboxOperation;
use App\Models\User;
use App\Models\Workspace;
use App\Services\Integrations\BatchManagerService;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BatchManagerTest extends TestCase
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
        $svc = app(BatchManagerService::class);
        $svc->throttleMicros = 0;
        $this->app->instance(BatchManagerService::class, $svc);
        Sanctum::actingAs(User::where('email', 'operator@revcadence.local')->first());
    }

    private function fakeInstantly(): void
    {
        $acct = fn ($e, $tag, $status = 1) => ['email' => $e, 'status' => $status, 'warmup_status' => 1, 'stat_warmup_score' => 100,
            'daily_limit' => 5, 'timestamp_warmup_start' => '2026-10-01T00:00:00Z', 'tags' => [['id' => $tag, 'label' => $tag]]];

        Http::fake([
            'api.instantly.ai/api/v2/custom-tags/toggle-resource' => Http::response(['success' => true]),
            'api.instantly.ai/api/v2/custom-tags/*' => Http::response(['id' => 'T1', 'label' => 'Renamed']),
            'api.instantly.ai/api/v2/custom-tags*' => fn (Request $r) => $r->method() === 'POST'
                ? Http::response(['id' => 'T9', 'label' => 'Batch 9'])
                : Http::response(['items' => [['id' => 'T1', 'label' => 'Batch 1'], ['id' => 'T2', 'label' => 'Batch 2']]]),
            'api.instantly.ai/api/v2/accounts/*/resume' => Http::response(['email' => 'x']),
            'api.instantly.ai/api/v2/accounts/*' => Http::response(['email' => 'x']),
            'api.instantly.ai/api/v2/accounts*' => Http::response(['items' => [
                $acct('a@bs.com', 'T1'), $acct('b@bs.com', 'T1'), $acct('c@bs.com', 'T2', 2), $acct('d@bs.com', 'T2'),
            ]]),
            'api.instantly.ai/api/v2/campaigns/C1' => fn (Request $r) => $r->method() === 'PATCH'
                ? Http::response(['id' => 'C1'])
                : Http::response(['id' => 'C1', 'name' => 'Camp', 'status' => 1, 'email_list' => ['a@bs.com', 'z@other.com'], 'email_tag_list' => ['T1']]),
            'api.instantly.ai/api/v2/campaigns*' => Http::response(['items' => [
                ['id' => 'C1', 'name' => 'Camp', 'status' => 1],
                ['id' => 'C2', 'name' => 'Old', 'status' => 3],
            ]]),
        ]);
    }

    public function test_overview_returns_tags_mailboxes_and_campaign_senders(): void
    {
        $this->fakeInstantly();
        $d = $this->getJson("/api/instantly/workspaces/{$this->ws->id}/batch-overview")->assertOk()->json('data');

        $this->assertCount(2, $d['tags']);
        $this->assertCount(4, $d['mailboxes']);
        $this->assertSame(['T1'], $d['mailboxes'][0]['tag_ids']);
        $c1 = collect($d['campaigns'])->firstWhere('id', 'C1');
        $this->assertTrue($c1['sending'] && $c1['senders_known']);
        $this->assertSame(['T1'], $c1['email_tag_list']);
        // Completed campaigns are not detail-fetched.
        $this->assertFalse(collect($d['campaigns'])->firstWhere('id', 'C2')['senders_known']);
    }

    public function test_rotation_swaps_the_tag_and_drops_listed_old_mailboxes(): void
    {
        $this->fakeInstantly();
        $url = "/api/instantly/workspaces/{$this->ws->id}/batches/rotate";
        $body = ['from_tag_id' => 'T1', 'to_tag_id' => 'T2', 'campaign_ids' => ['C1'], 'resume_paused' => true, 'daily_limit' => 10];

        $p = $this->postJson($url, $body + ['dry_run' => true])->assertOk()->json('data');
        $this->assertSame([2, 2, 1], [$p['from_mailboxes'], $p['to_mailboxes'], $p['to_paused']]);
        $this->assertSame([3, 3, 2], [$p['campaigns'][0]['senders_before'], $p['campaigns'][0]['senders_after'], $p['campaigns'][0]['from_removed']]);

        $id = $this->postJson($url, $body)->assertStatus(202)->json('data.id');
        $op = MailboxOperation::find($id);
        $this->assertSame('completed', $op->status, implode("\n", $op->log ?? []));

        Http::assertSent(fn (Request $r) => $r->method() === 'PATCH' && str_ends_with($r->url(), '/campaigns/C1')
            && $r['email_tag_list'] === ['T2'] && $r['email_list'] === ['z@other.com']);
        Http::assertSent(fn (Request $r) => str_ends_with($r->url(), '/accounts/c%40bs.com/resume'));
        Http::assertSent(fn (Request $r) => $r->method() === 'PATCH' && str_contains($r->url(), '/accounts/') && $r['daily_limit'] === 10);
    }

    public function test_exclusive_move_untags_other_batches_then_tags_target(): void
    {
        $this->fakeInstantly();
        $id = $this->postJson("/api/instantly/workspaces/{$this->ws->id}/batches/move", [
            'emails' => ['a@bs.com'], 'to_tag_id' => 'T2', 'exclusive' => true,
        ])->assertStatus(202)->json('data.id');

        $this->assertSame('completed', MailboxOperation::find($id)->status);
        Http::assertSent(fn (Request $r) => str_ends_with($r->url(), 'toggle-resource') && $r['assign'] === false && $r['tag_ids'] === ['T1'] && $r['resource_ids'] === ['a@bs.com']);
        Http::assertSent(fn (Request $r) => str_ends_with($r->url(), 'toggle-resource') && $r['assign'] === true && $r['tag_ids'] === ['T2']);
    }

    public function test_tag_crud_and_viewer_is_blocked(): void
    {
        $this->fakeInstantly();
        $base = "/api/instantly/workspaces/{$this->ws->id}/tags";
        $this->postJson($base, ['label' => 'Batch 9'])->assertStatus(201)->assertJsonPath('data.id', 'T9');
        $this->patchJson("$base/T1", ['label' => ' Renamed '])->assertOk();
        Http::assertSent(fn (Request $r) => $r->method() === 'PATCH' && str_ends_with($r->url(), '/custom-tags/T1') && $r['label'] === 'Renamed');
        $this->deleteJson("$base/T1")->assertOk();
        Http::assertSent(fn (Request $r) => $r->method() === 'DELETE' && str_ends_with($r->url(), '/custom-tags/T1'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'instantly.tag.deleted']);

        Sanctum::actingAs(User::where('email', 'viewer@revcadence.local')->first());
        $this->postJson($base, ['label' => 'Nope'])->assertForbidden();
    }
}
