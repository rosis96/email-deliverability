<?php

use App\Http\Controllers\Api\ApprovalController;
use App\Http\Controllers\Api\AuditLogController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\BatchController;
use App\Http\Controllers\Api\BatchManagerController;
use App\Http\Controllers\Api\DailyActivityController;
use App\Http\Controllers\Api\DashboardController;
use App\Http\Controllers\Api\InfrastructurePlanController;
use App\Http\Controllers\Api\InstantlyAccountController;
use App\Http\Controllers\Api\InstantlyBatchController;
use App\Http\Controllers\Api\IntegrationController;
use App\Http\Controllers\Api\MailboxController;
use App\Http\Controllers\Api\PerformanceController;
use App\Http\Controllers\Api\PlacementTestController;
use App\Http\Controllers\Api\ProblemController;
use App\Http\Controllers\Api\RotationController;
use App\Http\Controllers\Api\SettingsController;
use App\Http\Controllers\Api\WorkspaceController;
use Illuminate\Support\Facades\Route;

// Public
Route::post('/login', [AuthController::class, 'login']);

Route::middleware('auth:sanctum')->group(function () {
    // Session
    Route::get('/me', [AuthController::class, 'me']);
    Route::post('/logout', [AuthController::class, 'logout']);

    // --- Read endpoints (any authenticated role, including viewer) ---
    Route::get('/dashboard/overview', [DashboardController::class, 'overview']);
    Route::get('/dashboard/batches', [DashboardController::class, 'batches']);

    Route::get('/workspaces', [WorkspaceController::class, 'index']);
    Route::get('/workspaces/{workspace}', [WorkspaceController::class, 'show']);

    Route::get('/batches', [BatchController::class, 'index']);
    Route::get('/batches/{batch}', [BatchController::class, 'show']);
    Route::get('/batches/{batch}/activity', [DailyActivityController::class, 'index']);

    Route::get('/problems', [ProblemController::class, 'index']);
    Route::get('/problems/{problem}', [ProblemController::class, 'show']);

    Route::get('/rotation/candidates', [RotationController::class, 'candidates']);
    Route::get('/rotation/plans', [RotationController::class, 'plans']);

    Route::get('/placement-tests', [PlacementTestController::class, 'index']);
    Route::get('/integrations', [IntegrationController::class, 'index']);
    Route::get('/integrations/{integration}/logs', [IntegrationController::class, 'syncLogs']);
    Route::get('/settings', [SettingsController::class, 'index']);
    Route::get('/audit-logs', [AuditLogController::class, 'index']);

    Route::get('/approvals', [ApprovalController::class, 'index']);

    // --- Instantly Email Accounts: live reads (any authenticated role) ---
    Route::get('/instantly/workspaces', [InstantlyAccountController::class, 'workspaces']);
    Route::get('/instantly/workspaces/{workspace}/accounts', [InstantlyAccountController::class, 'index']);
    Route::get('/instantly/workspaces/{workspace}/tags', [InstantlyAccountController::class, 'tags']);
    Route::get('/instantly/workspaces/{workspace}/account', [InstantlyAccountController::class, 'show']);

    // --- Live batch manager (batch = Instantly tag), per workspace ---
    Route::get('/instantly/workspaces/{workspace}/batch-overview', [BatchManagerController::class, 'overview']);

    // --- Batch <-> Instantly: reads + previews (any authenticated role) ---
    Route::get('/batches/{batch}/mailboxes', [InstantlyBatchController::class, 'mailboxes']);
    Route::get('/batches/{batch}/operations', [InstantlyBatchController::class, 'operations']);
    Route::get('/batch-operations/{operation}', [InstantlyBatchController::class, 'operation']);
    Route::get('/unassigned-accounts', [InstantlyBatchController::class, 'unassignedSummary']);
    Route::get('/workspaces/{workspace}/unassigned-accounts', [InstantlyBatchController::class, 'unassigned']);
    Route::post('/batches/{batch}/instantly/preview', [InstantlyBatchController::class, 'preview']);

    // --- Mailbox overview + bulk-operation status (any authenticated role) ---
    Route::get('/mailboxes/summary', [MailboxController::class, 'summary']);
    Route::get('/instantly/workspaces/{workspace}/bulk-operations', [MailboxController::class, 'operations']);
    Route::get('/mailbox-operations/{operation}', [MailboxController::class, 'operation']);

    // --- Email Infrastructure & Meeting Forecasting (read) ---
    Route::get('/infrastructure/plans', [InfrastructurePlanController::class, 'index']);

    // --- Campaigns & performance (merged from Campaign OS) ---
    Route::get('/instantly/workspaces/{workspace}/performance', [PerformanceController::class, 'performance']);
    Route::get('/workspaces/{workspace}/target', [PerformanceController::class, 'target']);
    Route::get('/performance/overview', [PerformanceController::class, 'overview']);

    // --- Operational writes (super_admin, deliverability_manager, operator) ---
    Route::middleware('role:super_admin,deliverability_manager,operator')->group(function () {
        Route::post('/batches', [BatchController::class, 'store']);
        Route::patch('/batches/{batch}', [BatchController::class, 'update']);
        Route::post('/batches/{batch}/transition', [BatchController::class, 'transition']);
        Route::delete('/batches/{batch}', [BatchController::class, 'destroy']);

        Route::post('/batches/{batch}/activity', [DailyActivityController::class, 'store']);
        Route::post('/activity/import', [DailyActivityController::class, 'import']);

        Route::post('/batches/{batch}/detect', [ProblemController::class, 'detect']);
        Route::post('/problems', [ProblemController::class, 'store']);
        Route::patch('/problems/{problem}', [ProblemController::class, 'update']);

        Route::post('/rotation/plans', [RotationController::class, 'store']);
        Route::patch('/rotation/plans/{rotationPlan}', [RotationController::class, 'update']);

        Route::post('/placement-tests', [PlacementTestController::class, 'store']);

        // Any non-viewer can REQUEST an approval.
        Route::post('/approvals', [ApprovalController::class, 'store']);
        Route::post('/approvals/{approval}/execute', [ApprovalController::class, 'execute']);

        // Instantly Email Accounts: direct writes to Instantly (audit-logged).
        Route::patch('/instantly/workspaces/{workspace}/account', [InstantlyAccountController::class, 'update']);
        Route::post('/instantly/workspaces/{workspace}/account/pause', [InstantlyAccountController::class, 'pause']);
        Route::post('/instantly/workspaces/{workspace}/account/resume', [InstantlyAccountController::class, 'resume']);
        Route::post('/instantly/workspaces/{workspace}/account/warmup', [InstantlyAccountController::class, 'warmup']);
        // Bulk edit many mailboxes (selection / whole tag / filter).
        Route::post('/instantly/workspaces/{workspace}/bulk', [MailboxController::class, 'bulk']);

        // Live batch manager writes: tags, moving mailboxes, campaign rotation.
        Route::post('/instantly/workspaces/{workspace}/tags', [BatchManagerController::class, 'createTag']);
        Route::patch('/instantly/workspaces/{workspace}/tags/{tag}', [BatchManagerController::class, 'updateTag']);
        Route::delete('/instantly/workspaces/{workspace}/tags/{tag}', [BatchManagerController::class, 'deleteTag']);
        Route::post('/instantly/workspaces/{workspace}/batches/move', [BatchManagerController::class, 'move']);
        Route::post('/instantly/workspaces/{workspace}/batches/rotate', [BatchManagerController::class, 'rotate']);

        // Infrastructure plan inputs (audit-logged).
        Route::put('/infrastructure/plans/{workspace}', [InfrastructurePlanController::class, 'update']);

        // Monthly meeting commitment + meetings delivered (audit-logged).
        Route::put('/workspaces/{workspace}/target', [PerformanceController::class, 'saveTarget']);
    });

    // --- Decisions restricted to managers/admins ---
    Route::middleware('role:super_admin,deliverability_manager')->group(function () {
        Route::put('/settings', [SettingsController::class, 'update']);

        // Workspace management (soft delete; removes the stored Instantly key).
        Route::post('/workspaces', [WorkspaceController::class, 'store']);
        Route::patch('/workspaces/{workspace}', [WorkspaceController::class, 'update']);
        Route::delete('/workspaces/{workspace}', [WorkspaceController::class, 'destroy']);
        Route::post('/approvals/{approval}/approve', [ApprovalController::class, 'approve']);
        Route::post('/approvals/{approval}/reject', [ApprovalController::class, 'reject']);

        // Integration credentials + sync (read-only toward the provider).
        Route::post('/integrations/connect', [IntegrationController::class, 'connect']);
        Route::post('/integrations/{integration}/sync', [IntegrationController::class, 'sync']);

        // Batch-wide writes to Instantly (tags, stage settings, campaign rotation).
        Route::post('/batches/{batch}/instantly/apply', [InstantlyBatchController::class, 'apply']);
        Route::post('/batches/{batch}/assign', [InstantlyBatchController::class, 'assign']);
    });
});
