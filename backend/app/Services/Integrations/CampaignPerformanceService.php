<?php

namespace App\Services\Integrations;

use App\Models\IntegrationConnection;
use App\Models\Workspace;
use Illuminate\Support\Facades\Cache;
use RuntimeException;

/**
 * Live campaign performance for one workspace over a date range, read from
 * Instantly's campaign analytics (replaces Campaign OS's hand-typed Daily
 * Updates). Read-only; cached briefly because the analytics calls are slow.
 *
 * Instantly reports sends, leads, replies, bounces and opportunities. It has
 * NO booked-meeting figure; meetings come from the workspace target instead.
 */
class CampaignPerformanceService
{
    private const TTL = 300;

    public function performance(Workspace $workspace, string $start, string $end, bool $refresh = false): array
    {
        $key = "campaign-performance:v1:{$workspace->id}:{$start}:{$end}";
        if ($refresh) {
            Cache::forget($key);
        }

        return Cache::remember($key, self::TTL, fn () => $this->fetch($workspace, $start, $end));
    }

    private function fetch(Workspace $workspace, string $start, string $end): array
    {
        $client = $this->client($workspace);

        $campaigns = array_map(fn (array $c) => [
            'id' => $c['campaign_id'] ?? null,
            'name' => $c['campaign_name'] ?? 'Untitled campaign',
            'status' => $c['campaign_status'] ?? null,
            'status_label' => BatchManagerService::CAMPAIGN_STATUS[$c['campaign_status'] ?? 999] ?? 'Unknown',
            'sending' => in_array($c['campaign_status'] ?? null, BatchManagerService::SENDING, true),
            'leads' => $this->int($c, 'leads_count'),
            'contacted' => $this->int($c, 'contacted_count'),
            'new_contacted' => $this->int($c, 'new_leads_contacted_count'),
            'sent' => $this->int($c, 'emails_sent_count'),
            // Unique human replies (Instantly excludes automatic replies from this count).
            'replies' => $this->int($c, 'reply_count_unique') ?? $this->int($c, 'reply_count'),
            'auto_replies' => $this->int($c, 'reply_count_automatic'),
            'bounced' => $this->int($c, 'bounced_count'),
            'unsubscribed' => $this->int($c, 'unsubscribed_count'),
            'completed' => $this->int($c, 'completed_count'),
            'opportunities' => $this->int($c, 'total_opportunities'),
        ], $client->campaignsAnalytics($start, $end));

        $daily = array_map(fn (array $d) => [
            'date' => $d['date'] ?? null,
            'sent' => $this->int($d, 'sent') ?? 0,
            'contacted' => $this->int($d, 'contacted') ?? 0,
            'new_contacted' => $this->int($d, 'new_leads_contacted') ?? 0,
            'replies' => $this->int($d, 'unique_replies') ?? $this->int($d, 'replies') ?? 0,
            'opportunities' => $this->int($d, 'unique_opportunities') ?? $this->int($d, 'opportunities') ?? 0,
        ], $client->campaignsDailyAnalytics($start, $end));
        usort($daily, fn ($a, $b) => strcmp((string) $a['date'], (string) $b['date']));

        // Sort: sending campaigns first, then by emails sent in the range.
        usort($campaigns, fn ($a, $b) => [$b['sending'], $b['sent'] ?? 0] <=> [$a['sending'], $a['sent'] ?? 0]);

        return [
            'start' => $start,
            'end' => $end,
            'campaigns' => $campaigns,
            'daily' => $daily,
            'fetched_at' => now()->toIso8601String(),
        ];
    }

    private function int(array $row, string $key): ?int
    {
        return is_numeric($row[$key] ?? null) ? (int) $row[$key] : null;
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
