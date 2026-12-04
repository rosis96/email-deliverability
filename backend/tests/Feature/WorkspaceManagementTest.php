<?php

namespace Tests\Feature;

use App\Models\IntegrationConnection;
use App\Models\User;
use App\Models\Workspace;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class WorkspaceManagementTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    private function manager(): void
    {
        Sanctum::actingAs(User::where('email', 'manager@revcadence.local')->first());
    }

    public function test_operator_and_viewer_cannot_manage_workspaces(): void
    {
        $ws = Workspace::where('code', 'BS')->first();
        foreach (['viewer@revcadence.local', 'operator@revcadence.local'] as $email) {
            Sanctum::actingAs(User::where('email', $email)->first());
            $this->postJson('/api/workspaces', ['name' => 'X', 'code' => 'X', 'status' => 'active'])->assertForbidden();
            $this->patchJson("/api/workspaces/{$ws->id}", ['name' => 'X', 'code' => 'BS', 'status' => 'active'])->assertForbidden();
            $this->deleteJson("/api/workspaces/{$ws->id}")->assertForbidden();
        }
    }

    public function test_create_and_edit_workspace(): void
    {
        $this->manager();
        $id = $this->postJson('/api/workspaces', ['name' => 'Acme', 'code' => 'acme', 'status' => 'active'])
            ->assertCreated()->assertJsonPath('data.code', 'ACME')->json('data.id');

        $this->postJson('/api/workspaces', ['name' => 'Dup', 'code' => 'ACME', 'status' => 'active'])
            ->assertStatus(422)->assertJsonValidationErrors(['code']);

        $this->patchJson("/api/workspaces/{$id}", ['name' => 'Acme Inc', 'code' => 'ACME', 'status' => 'expired', 'notes' => 'Plan lapsed'])
            ->assertOk()->assertJsonPath('data.name', 'Acme Inc')->assertJsonPath('data.counts_toward_totals', false);
        $this->assertDatabaseHas('audit_logs', ['action' => 'workspace.updated', 'entity_id' => $id]);
    }

    public function test_delete_soft_deletes_removes_key_and_frees_code(): void
    {
        $this->manager();
        $ws = Workspace::where('code', 'BS')->first();
        IntegrationConnection::updateOrCreate(
            ['provider' => 'instantly', 'workspace_id' => $ws->id],
            ['credentials' => 'test-key-1234567890', 'status' => 'connected'],
        );

        $this->deleteJson("/api/workspaces/{$ws->id}")->assertOk();

        $this->assertSoftDeleted('workspaces', ['id' => $ws->id]);
        $this->assertSame(0, IntegrationConnection::where('workspace_id', $ws->id)->count());
        $this->getJson('/api/instantly/workspaces')->assertOk()->assertJsonMissing(['workspace_id' => $ws->id]);
        $this->assertNotContains($ws->id, collect($this->getJson('/api/workspaces')->json('data'))->pluck('id'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'workspace.deleted', 'entity_id' => $ws->id]);

        // The code can be reused.
        $this->postJson('/api/workspaces', ['name' => 'Big Smile 2', 'code' => 'BS', 'status' => 'active'])->assertCreated();
    }
}
