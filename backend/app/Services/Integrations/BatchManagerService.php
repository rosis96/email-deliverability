<?php

namespace App\Services\Integrations;

use App\Models\IntegrationConnection;
use App\Models\MailboxOperation;
use App\Models\Workspace;
use App\Services\AuditLogger;
use Illuminate\Support\Facades\Cache;
use RuntimeException;
use Throwable;

/**
 * Live, per-workspace batch management on top of Instantly. A "batch" is an
 * Instantly custom tag. Everything is read straight from the workspace's API
 * key (cached briefly) — nothing depends on the app's own batch registry.
 *
 *   overview — tags + every mailbox (with its tags) + campaigns and the
 *              tags/mailboxes each campaign sends from. Readiness ("which
 *              batch to use next") is computed client-side so thresholds can
 *              be tuned without a round trip.
 *   tags     — create / rename / delete
 *   move     — put mailboxes into a batch (optionally removing other batches)
 *   rotate   — swap one batch for another in chosen campaigns
 */
class BatchManagerService
{
    public const CAMPAIGN_STATUS = [
        0 => 'Draft', 1 => 'Active', 2 => 'Paused', 3 => 'Completed',
        4 => 'Running subsequences', -99 => 'Account suspended',
        -1 => 'Accounts unhealthy', -2 => 'Bounce protect',
    ];

    /** Campaign statuses that are actually sending (or about to). */
    public const SENDING = [1, 4, -1, -2];

    private const TTL = 300;

    public int $throttleMicros = 150000;

    public function __construct(private AuditLogger $audit) {}

    // ------------------------------------------------------------------
    // Reads
    // ------------------------------------------------------------------

    public function overview(Workspace $workspace, bool $refresh = false): array
    {
        $key = $this->cacheKey($workspace);
        if ($refresh) {
            Cache::forget($key);
        }

        return Cache::remember($key, self::TTL, fn () => $this->fetch($workspace));
    }

    public function forget(Workspace $workspace): void
    {
        Cache::forget($this->cacheKey($workspace));
    }

    private function cacheKey(Workspace $workspace): string
    {
        return 'batch-manager:v2:'.$workspace->id;
    }

    private function fetch(Workspace $workspace): array
    {
        $client = $this->client($workspace);

        $tags = array_map(fn ($t) => [
            'id' => (string) $t['id'],
            'label' => (string) ($t['label'] ?? '(unnamed)'),
            'description' => $t['description'] ?? null,
            'created_at' => $t['timestamp_created'] ?? null,
        ], $client->listCustomTags());

        $mailboxes = array_map(fn ($a) => [
            'email' => $a['email'] ?? null,
            'provider_code' => $a['provider_code'] ?? null,
            'status' => $a['status'] ?? null,
            'warmup_status' => $a['warmup_status'] ?? null,
            'warmup_score' => $a['stat_warmup_score'] ?? null,
            'warmup_started_at' => $a['timestamp_warmup_start'] ?? null,
            'warmup_limit' => $a['warmup']['limit'] ?? null,
            'warmup_increment' => isset($a['warmup']['increment']) ? (string) $a['warmup']['increment'] : null,
            'warmup_reply_rate' => $a['warmup']['reply_rate'] ?? null,
            'daily_limit' => $a['daily_limit'] ?? null,
            'sending_gap' => $a['sending_gap'] ?? null,
            'enable_slow_ramp' => $a['enable_slow_ramp'] ?? null,
            'created_at' => $a['timestamp_created'] ?? null,
            'tag_ids' => array_values(array_filter(array_map(fn ($t) => $t['id'] ?? null, $a['tags'] ?? []))),
        ], array_values(array_filter($client->allAccounts(), fn ($a) => ! empty($a['email']))));

        $campaigns = [];
        foreach ($client->listCampaigns() as $c) {
            $status = $c['status'] ?? null;
            $row = [
                'id' => (string) $c['id'],
                'name' => (string) ($c['name'] ?? ''),
                'status' => $status,
                'status_label' => self::CAMPAIGN_STATUS[$status] ?? 'Unknown',
                'sending' => in_array($status, self::SENDING, true),
                'email_list' => [],
                'email_tag_list' => [],
                'senders_known' => false,
            ];
            // Completed campaigns don't send any more — skip the detail call.
            if ($status !== 3) {
                try {
                    $full = $client->getCampaign($row['id']);
                    $row['email_list'] = array_values(array_filter($full['email_list'] ?? [], 'is_string'));
                    $row['email_tag_list'] = array_values(array_filter($full['email_tag_list'] ?? [], 'is_string'));
                    $row['senders_known'] = true;
                } catch (Throwable) {
                    // leave senders unknown; the UI says so
                }
                usleep(60000);
            }
            $campaigns[] = $row;
        }

        return [
            'workspace' => ['id' => $workspace->id, 'name' => $workspace->name, 'code' => $workspace->code],
            'tags' => $tags,
            'mailboxes' => $mailboxes,
            'campaigns' => $campaigns,
            'fetched_at' => now()->toIso8601String(),
        ];
    }

    // ------------------------------------------------------------------
    // Tag management (synchronous, audit-logged)
    // ------------------------------------------------------------------

    public function createTag(Workspace $workspace, string $label, ?string $description): array
    {
        $tag = $this->client($workspace)->createCustomTag(trim($label), $description ?: null);
        $this->audit->log('instantly.tag.created', null, ['workspace' => $workspace->code, 'label' => $label], entityType: 'instantly_tag', entityId: $tag['id'] ?? null);
        $this->forget($workspace);

        return $tag;
    }

    public function updateTag(Workspace $workspace, string $tagId, array $body): array
    {
        $tag = $this->client($workspace)->updateCustomTag($tagId, $body);
        $this->audit->log('instantly.tag.updated', null, ['workspace' => $workspace->code] + $body, entityType: 'instantly_tag', entityId: $tagId);
        $this->forget($workspace);

        return $tag;
    }

    public function deleteTag(Workspace $workspace, string $tagId): void
    {
        $label = collect($this->overview($workspace)['tags'])->firstWhere('id', $tagId)['label'] ?? $tagId;
        $this->client($workspace)->deleteCustomTag($tagId);
        $this->audit->log('instantly.tag.deleted', null, ['workspace' => $workspace->code, 'label' => $label], entityType: 'instantly_tag', entityId: $tagId);
        $this->forget($workspace);
    }

    // ------------------------------------------------------------------
    // Move mailboxes between batches (background op)
    // ------------------------------------------------------------------

    /** @param array<int,string> $emails */
    public function queueMove(Workspace $workspace, array $emails, ?string $toTagId, bool $exclusive, ?int $userId): MailboxOperation
    {
        return MailboxOperation::create([
            'workspace_id' => $workspace->id,
            'action' => 'move_batch',
            'params' => ['to_tag_id' => $toTagId, 'exclusive' => $exclusive],
            'emails' => array_values(array_unique($emails)),
            'total' => count(array_unique($emails)),
            'status' => 'queued',
            'user_id' => $userId,
        ]);
    }

    // ------------------------------------------------------------------
    // Rotation
    // ------------------------------------------------------------------

    /**
     * What swapping $from for $to in the given campaigns would do.
     *
     * @param  array<int,string>  $campaignIds
     */
    public function previewRotation(Workspace $workspace, string $fromTag, string $toTag, array $campaignIds): array
    {
        if ($fromTag === $toTag) {
            throw new RuntimeException('Pick two different batches.');
        }
        $o = $this->overview($workspace);
        $tags = collect($o['tags'])->keyBy('id');
        if (! $tags->has($fromTag) || ! $tags->has($toTag)) {
            throw new RuntimeException('One of the batches no longer exists in Instantly — refresh and try again.');
        }
        $members = $this->members($o);
        $fromSet = array_flip(array_map('strtolower', $members[$fromTag] ?? []));
        $to = $members[$toTag] ?? [];

        $rows = [];
        $warnings = [];
        foreach ($o['campaigns'] as $c) {
            if (! in_array($c['id'], $campaignIds, true)) {
                continue;
            }
            $before = $this->senders($c, $members);
            $after = $this->rewrite($c, $fromTag, $toTag, $members[$fromTag] ?? []);
            $afterSenders = $this->senders(['email_list' => $after['email_list'], 'email_tag_list' => $after['email_tag_list']], $members);
            $stillFrom = count(array_filter($afterSenders, fn ($e) => isset($fromSet[strtolower($e)])));
            if ($stillFrom > 0) {
                $warnings[] = "\"{$c['name']}\": {$stillFrom} mailbox(es) of {$tags[$fromTag]['label']} still send through another batch tag they also carry.";
            }
            if (! $c['senders_known']) {
                $warnings[] = "\"{$c['name']}\": could not read its sending accounts — skipped.";
            }
            $rows[] = [
                'id' => $c['id'], 'name' => $c['name'], 'status_label' => $c['status_label'],
                'senders_before' => count($before), 'senders_after' => count($afterSenders),
                'from_removed' => count($before) - count(array_filter($before, fn ($e) => ! isset($fromSet[strtolower($e)]))),
            ];
        }

        $toBoxes = array_filter($o['mailboxes'], fn ($m) => in_array($toTag, $m['tag_ids'], true));
        $errors = count(array_filter($toBoxes, fn ($m) => ($m['status'] ?? 1) < 0));
        $paused = count(array_filter($toBoxes, fn ($m) => ($m['status'] ?? 1) === 2));
        if (! $to) {
            $warnings[] = "{$tags[$toTag]['label']} has no mailboxes — the campaigns would lose these senders with no replacement.";
        }
        if ($errors) {
            $warnings[] = "{$errors} mailbox(es) in {$tags[$toTag]['label']} are in an error state.";
        }
        if (! $rows) {
            $warnings[] = 'No campaigns selected.';
        }

        return [
            'from' => $tags[$fromTag], 'to' => $tags[$toTag],
            'from_mailboxes' => count($members[$fromTag] ?? []), 'to_mailboxes' => count($to),
            'to_paused' => $paused, 'to_errors' => $errors,
            'campaigns' => $rows, 'warnings' => array_values(array_unique($warnings)),
        ];
    }

    public function queueRotation(Workspace $workspace, array $params, ?int $userId): MailboxOperation
    {
        $o = $this->overview($workspace);
        $to = $this->members($o)[$params['to_tag_id']] ?? [];

        return MailboxOperation::create([
            'workspace_id' => $workspace->id,
            'action' => 'rotate_batch',
            'params' => $params,
            'emails' => $to,
            'total' => count($params['campaign_ids']) + (($params['resume_paused'] ?? false) || ($params['daily_limit'] ?? null) !== null ? count($to) : 0),
            'status' => 'queued',
            'user_id' => $userId,
        ]);
    }

    // ------------------------------------------------------------------
    // Background execution
    // ------------------------------------------------------------------

    public function run(MailboxOperation $op): MailboxOperation
    {
        @set_time_limit(0);
        $op->update(['status' => 'running', 'started_at' => now()]);
        $workspace = $op->workspace;

        try {
            match ($op->action) {
                'move_batch' => $this->runMove($op, $workspace),
                'rotate_batch' => $this->runRotate($op, $workspace),
                default => throw new RuntimeException("Unknown operation {$op->action}"),
            };
            $op->status = $op->failed > 0 ? 'completed_with_errors' : 'completed';
            $op->note("Done: {$op->done} step(s)".($op->failed ? ", {$op->failed} failed" : '').'.');
        } catch (Throwable $e) {
            $op->status = 'failed';
            $op->error = $e->getMessage();
            $op->note('FAILED: '.$e->getMessage());
        }
        $op->finished_at = now();
        $op->save();
        $this->forget($workspace);

        $this->audit->log('instantly.'.$op->action, null, [
            'operation' => $op->id, 'workspace' => $workspace->code, 'params' => $op->params,
            'mailboxes' => count($op->emails ?? []), 'done' => $op->done, 'failed' => $op->failed,
        ], $op->user, 'mailbox_operation', $op->id);

        return $op;
    }

    private function runMove(MailboxOperation $op, Workspace $workspace): void
    {
        $client = $this->client($workspace);
        $emails = $op->emails ?? [];
        $to = $op->params['to_tag_id'] ?? null;
        $set = array_flip(array_map('strtolower', $emails));

        if ($op->params['exclusive'] ?? false) {
            // Unassign every OTHER tag these mailboxes carry right now.
            $o = $this->overview($workspace, true);
            $byTag = [];
            foreach ($o['mailboxes'] as $m) {
                if (! isset($set[strtolower($m['email'])])) {
                    continue;
                }
                foreach ($m['tag_ids'] as $t) {
                    if ($t !== $to) {
                        $byTag[$t][] = $m['email'];
                    }
                }
            }
            $labels = collect($o['tags'])->pluck('label', 'id');
            foreach ($byTag as $tagId => $list) {
                foreach (array_chunk($list, 100) as $chunk) {
                    try {
                        $this->retry(fn () => $client->toggleAccountTags([$tagId], $chunk, false));
                        $op->note('Removed '.count($chunk).' mailbox(es) from '.($labels[$tagId] ?? $tagId).'.');
                    } catch (Throwable $e) {
                        $op->note('Could not remove from '.($labels[$tagId] ?? $tagId).': '.$e->getMessage());
                    }
                }
            }
            $op->save();
        }

        if ($to) {
            foreach (array_chunk($emails, 100) as $chunk) {
                try {
                    $this->retry(fn () => $client->toggleAccountTags([$to], $chunk, true));
                    $op->done += count($chunk);
                } catch (Throwable $e) {
                    $op->failed += count($chunk);
                    $op->note('Tagging failed for '.count($chunk).' mailbox(es): '.$e->getMessage());
                }
                $op->save();
            }
        } else {
            $op->done = count($emails);
        }
    }

    private function runRotate(MailboxOperation $op, Workspace $workspace): void
    {
        $p = $op->params;
        $client = $this->client($workspace);
        $o = $this->overview($workspace, true);
        $members = $this->members($o);
        $fromMembers = $members[$p['from_tag_id']] ?? [];

        foreach ($o['campaigns'] as $c) {
            if (! in_array($c['id'], $p['campaign_ids'], true)) {
                continue;
            }
            if (! $c['senders_known']) {
                $op->failed++;
                $op->note("\"{$c['name']}\": sending accounts unreadable — skipped.");

                continue;
            }
            try {
                $sel = $this->rewrite($c, $p['from_tag_id'], $p['to_tag_id'], $fromMembers);
                $this->retry(fn () => $client->setCampaignSending($c['id'], $sel));
                $op->done++;
                $op->note("\"{$c['name']}\": batch swapped.");
            } catch (Throwable $e) {
                $op->failed++;
                $op->note("\"{$c['name']}\": ".$e->getMessage());
            }
            $op->save();
        }

        $limit = $p['daily_limit'] ?? null;
        $resume = (bool) ($p['resume_paused'] ?? false);
        if ($limit === null && ! $resume) {
            return;
        }
        $state = collect($o['mailboxes'])->keyBy(fn ($m) => strtolower($m['email']));
        foreach ($op->emails ?? [] as $email) {
            $m = $state[strtolower($email)] ?? [];
            try {
                if ($resume && ($m['status'] ?? null) === 2) {
                    $this->retry(fn () => $client->resumeAccount($email));
                }
                if ($limit !== null && (int) ($m['daily_limit'] ?? -1) !== (int) $limit) {
                    $this->retry(fn () => $client->patchAccount($email, ['daily_limit' => (int) $limit]));
                }
                $op->done++;
            } catch (Throwable $e) {
                $op->failed++;
                if ($op->failed <= 10) {
                    $op->note("{$email}: ".$e->getMessage());
                }
            }
            if ($op->done % 20 === 0) {
                $op->save();
            }
            usleep($this->throttleMicros);
        }
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /** @return array<string, array<int,string>> tag id => member emails */
    public function members(array $overview): array
    {
        $map = [];
        foreach ($overview['mailboxes'] as $m) {
            foreach ($m['tag_ids'] as $t) {
                $map[$t][] = $m['email'];
            }
        }

        return $map;
    }

    /** Distinct mailboxes a campaign sends from (explicit list + tag members). */
    private function senders(array $c, array $members): array
    {
        $all = $c['email_list'];
        foreach ($c['email_tag_list'] as $t) {
            $all = array_merge($all, $members[$t] ?? []);
        }

        return array_values(array_unique(array_map('strtolower', $all)));
    }

    /**
     * New sending selection: drop the old batch (as a tag and as listed
     * mailboxes) and add the new batch by TAG, so later changes to the batch
     * flow into the campaign automatically.
     *
     * @return array{email_list: array, email_tag_list: array}
     */
    private function rewrite(array $c, string $fromTag, string $toTag, array $fromMembers): array
    {
        $rm = array_flip(array_map('strtolower', $fromMembers));
        $list = array_values(array_filter($c['email_list'], fn ($e) => ! isset($rm[strtolower($e)])));
        $tags = array_values(array_filter($c['email_tag_list'], fn ($t) => $t !== $fromTag));
        $tags[] = $toTag;

        return ['email_list' => $list, 'email_tag_list' => array_values(array_unique($tags))];
    }

    private function retry(callable $fn)
    {
        try {
            return $fn();
        } catch (RuntimeException $e) {
            if (! str_contains($e->getMessage(), '429')) {
                throw $e;
            }
            sleep(10);

            return $fn();
        }
    }

    private function client(Workspace $workspace): InstantlyClient
    {
        $key = IntegrationConnection::where('provider', 'instantly')
            ->where('workspace_id', $workspace->id)->first()?->apiKey();
        if (! $key) {
            throw new RuntimeException('No Instantly API key is configured for this workspace. Connect it under Integrations first.');
        }

        return new InstantlyClient($key);
    }
}
