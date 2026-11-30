<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MailboxOperation;
use App\Models\Workspace;
use App\Services\Integrations\BatchManagerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Throwable;

/** Live per-workspace batch (= Instantly tag) management: overview, tags, moves, rotation. */
class BatchManagerController extends Controller
{
    public function __construct(private BatchManagerService $service) {}

    public function overview(Request $request, Workspace $workspace): JsonResponse
    {
        return $this->guard(fn () => response()->json(['data' => $this->service->overview($workspace, $request->boolean('refresh'))]));
    }

    public function createTag(Request $request, Workspace $workspace): JsonResponse
    {
        $data = $request->validate([
            'label' => ['required', 'string', 'max:120', 'regex:/\S/'],
            'description' => ['nullable', 'string', 'max:500'],
        ]);

        return $this->guard(fn () => response()->json([
            'message' => "Batch \"{$data['label']}\" created in Instantly.",
            'data' => $this->service->createTag($workspace, $data['label'], $data['description'] ?? null),
        ], 201));
    }

    public function updateTag(Request $request, Workspace $workspace, string $tag): JsonResponse
    {
        $data = $request->validate([
            'label' => ['sometimes', 'string', 'max:120', 'regex:/\S/'],
            'description' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);
        if (! $data) {
            return response()->json(['message' => 'Nothing to change.'], 422);
        }
        if (isset($data['label'])) {
            $data['label'] = trim($data['label']);
        }

        return $this->guard(fn () => response()->json([
            'message' => 'Batch updated in Instantly.',
            'data' => $this->service->updateTag($workspace, $tag, $data),
        ]));
    }

    public function deleteTag(Workspace $workspace, string $tag): JsonResponse
    {
        return $this->guard(function () use ($workspace, $tag) {
            $this->service->deleteTag($workspace, $tag);

            return response()->json(['message' => 'Batch deleted in Instantly. Its mailboxes are untouched, just untagged.']);
        });
    }

    /** Put mailboxes into a batch. exclusive=true also removes them from every other batch. */
    public function move(Request $request, Workspace $workspace): JsonResponse
    {
        $data = $request->validate([
            'emails' => ['required', 'array', 'min:1', 'max:5000'],
            'emails.*' => ['email'],
            'to_tag_id' => ['nullable', 'string'],
            'exclusive' => ['sometimes', 'boolean'],
        ]);
        $exclusive = (bool) ($data['exclusive'] ?? false);
        if (empty($data['to_tag_id']) && ! $exclusive) {
            return response()->json(['message' => 'Choose a batch, or choose to remove the mailboxes from all batches.'], 422);
        }

        $op = $this->service->queueMove($workspace, $data['emails'], $data['to_tag_id'] ?? null, $exclusive, $request->user()?->id);
        $this->runAfterResponse($op->id);

        return response()->json(['message' => 'Moving '.count($data['emails']).' mailbox(es)…', 'data' => $op], 202);
    }

    /** Swap batch A for batch B in the chosen campaigns. dry_run=true returns a preview. */
    public function rotate(Request $request, Workspace $workspace): JsonResponse
    {
        $data = $request->validate([
            'from_tag_id' => ['required', 'string'],
            'to_tag_id' => ['required', 'string', 'different:from_tag_id'],
            'campaign_ids' => ['required', 'array', 'min:1'],
            'campaign_ids.*' => ['string'],
            'daily_limit' => ['nullable', 'integer', 'min:0', 'max:1000'],
            'resume_paused' => ['sometimes', 'boolean'],
            'dry_run' => ['sometimes', 'boolean'],
        ]);

        return $this->guard(function () use ($request, $workspace, $data) {
            $preview = $this->service->previewRotation($workspace, $data['from_tag_id'], $data['to_tag_id'], $data['campaign_ids']);
            if ($request->boolean('dry_run')) {
                return response()->json(['data' => $preview]);
            }
            $op = $this->service->queueRotation($workspace, [
                'from_tag_id' => $data['from_tag_id'],
                'to_tag_id' => $data['to_tag_id'],
                'campaign_ids' => array_values($data['campaign_ids']),
                'daily_limit' => $data['daily_limit'] ?? null,
                'resume_paused' => (bool) ($data['resume_paused'] ?? false),
                'from_label' => $preview['from']['label'],
                'to_label' => $preview['to']['label'],
            ], $request->user()?->id);
            $this->runAfterResponse($op->id);

            return response()->json([
                'message' => "Rotating {$preview['from']['label']} → {$preview['to']['label']} in ".count($data['campaign_ids']).' campaign(s)…',
                'data' => $op,
            ], 202);
        });
    }

    private function runAfterResponse(string $id): void
    {
        $service = $this->service;
        app()->terminating(function () use ($service, $id) {
            if (function_exists('fastcgi_finish_request')) {
                @fastcgi_finish_request();
            }
            $op = MailboxOperation::find($id);
            if ($op && $op->status === 'queued') {
                $service->run($op);
            }
        });
    }

    private function guard(callable $fn): JsonResponse
    {
        try {
            return $fn();
        } catch (Throwable $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }
}
