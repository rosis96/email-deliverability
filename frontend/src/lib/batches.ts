// Live batch manager: a "batch" is an Instantly custom tag. The backend returns
// raw tags / mailboxes / campaigns for one workspace; everything below is pure
// so readiness thresholds can be tuned instantly in the UI.

import type { Tone } from "./types";

export interface BmTag {
  id: string;
  label: string;
  description: string | null;
  created_at: string | null;
}

export interface BmMailbox {
  email: string;
  provider_code: number | null;
  status: number | null; // 1 active, 2 paused, 3 maintenance, <0 error
  warmup_status: number | null; // 1 on, 0 off, <0 banned/spam/suspended
  warmup_score: number | null;
  warmup_started_at: string | null;
  warmup_limit: number | null;
  daily_limit: number | null;
  // Optional: older cached overviews may not carry these yet.
  warmup_increment?: string | null;
  warmup_reply_rate?: number | null;
  sending_gap?: number | null;
  enable_slow_ramp?: boolean | null;
  created_at: string | null;
  tag_ids: string[];
}

export interface BmCampaign {
  id: string;
  name: string;
  status: number | null;
  status_label: string;
  sending: boolean;
  email_list: string[];
  email_tag_list: string[];
  senders_known: boolean;
}

export interface BmOverview {
  workspace: { id: string; name: string; code: string };
  tags: BmTag[];
  mailboxes: BmMailbox[];
  campaigns: BmCampaign[];
  fetched_at: string;
}

export interface Thresholds {
  minScore: number; // avg warmup score a batch needs to be "ready"
  minDays: number; // days of warmup before a mailbox is "ready"
  maxErrorPct: number; // above this a batch needs attention
}

export const DEFAULT_THRESHOLDS: Thresholds = { minScore: 95, minDays: 14, maxErrorPct: 5 };

export type MailboxState = "ready" | "warming" | "paused" | "attention";
export type BatchState = "sending" | "ready" | "warming" | "attention" | "empty";

export const NO_BATCH = "__none";

export const MAILBOX_STATE: Record<MailboxState, { label: string; tone: Tone }> = {
  ready: { label: "Ready", tone: "ok" },
  warming: { label: "Warming", tone: "info" },
  paused: { label: "Paused", tone: "neutral" },
  attention: { label: "Needs attention", tone: "bad" },
};

export const BATCH_STATE: Record<BatchState, { label: string; tone: Tone; hint: string }> = {
  sending: { label: "In use", tone: "accent", hint: "Sending in an active campaign" },
  ready: { label: "Ready to use", tone: "ok", hint: "Warmed up, healthy and not in a campaign" },
  warming: { label: "Warming", tone: "info", hint: "Not warmed up long enough yet" },
  attention: { label: "Needs attention", tone: "bad", hint: "Too many errors / low warmup score" },
  empty: { label: "Empty", tone: "neutral", hint: "No mailboxes carry this tag" },
};

export const STATUS_LABEL: Record<string, string> = {
  "1": "Active",
  "2": "Paused",
  "3": "Maintenance",
  "-1": "Connection error",
  "-2": "Soft bounce error",
  "-3": "Sending error",
};

export const PROVIDER_LABEL: Record<string, string> = {
  "1": "IMAP/SMTP",
  "2": "Google",
  "3": "Microsoft",
  "4": "Office 365",
  "8": "IMAP/SMTP",
  "11": "Maildoso",
};

const DAY = 86_400_000;

export function warmupDays(m: BmMailbox, now = Date.now()): number | null {
  if (!m.warmup_started_at) return null;
  const t = Date.parse(m.warmup_started_at);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : null;
}

export function mailboxState(m: BmMailbox, th: Thresholds, now = Date.now()): MailboxState {
  if ((m.status ?? 1) < 0 || (m.warmup_status ?? 0) < 0) return "attention";
  if (m.status === 2) return "paused";
  const days = warmupDays(m, now);
  if (m.warmup_status !== 1 && days == null) return "warming";
  if ((days ?? 0) < th.minDays || (m.warmup_score ?? 0) < th.minScore) return "warming";
  return "ready";
}

export interface BatchStats {
  id: string; // tag id or NO_BATCH
  label: string;
  tag: BmTag | null;
  total: number;
  active: number;
  paused: number;
  errors: number;
  warmupOn: number;
  ready: number;
  avgScore: number | null;
  medianDays: number | null;
  daysToReady: number | null;
  capacity: number; // sum of daily limits of active mailboxes
  errorPct: number;
  campaigns: BmCampaign[]; // every campaign sending from this batch
  sendingCampaigns: BmCampaign[];
  state: BatchState;
  issues: string[];
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Which campaigns send from which batch (by tag, or by listing its mailboxes). */
function campaignsByBatch(o: BmOverview): Map<string, BmCampaign[]> {
  const tagsOf = new Map(o.mailboxes.map((m) => [m.email.toLowerCase(), m.tag_ids]));
  const out = new Map<string, BmCampaign[]>();
  for (const c of o.campaigns) {
    const ids = new Set<string>(c.email_tag_list);
    for (const e of c.email_list) {
      const t = tagsOf.get(e.toLowerCase());
      if (t && t.length) t.forEach((x) => ids.add(x));
      else ids.add(NO_BATCH);
    }
    for (const id of ids) out.set(id, [...(out.get(id) ?? []), c]);
  }
  return out;
}

export function batchStats(o: BmOverview, th: Thresholds, now = Date.now()): BatchStats[] {
  const byCampaign = campaignsByBatch(o);
  const groups = new Map<string, BmMailbox[]>(o.tags.map((t) => [t.id, []]));
  const untagged: BmMailbox[] = [];
  for (const m of o.mailboxes) {
    if (!m.tag_ids.length) untagged.push(m);
    for (const t of m.tag_ids) groups.set(t, [...(groups.get(t) ?? []), m]);
  }

  const build = (id: string, label: string, tag: BmTag | null, boxes: BmMailbox[]): BatchStats => {
    const scores = boxes.map((m) => m.warmup_score).filter((x): x is number => typeof x === "number");
    const days = boxes.map((m) => warmupDays(m, now)).filter((x): x is number => x != null);
    const errors = boxes.filter((m) => (m.status ?? 1) < 0 || (m.warmup_status ?? 0) < 0).length;
    const ready = boxes.filter((m) => mailboxState(m, th, now) === "ready").length;
    const avgScore = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;
    const medianDays = median(days);
    const errorPct = boxes.length ? (errors / boxes.length) * 100 : 0;
    const campaigns = byCampaign.get(id) ?? [];
    const sendingCampaigns = campaigns.filter((c) => c.sending);

    const issues: string[] = [];
    if (errorPct > th.maxErrorPct) issues.push(`${errors} mailbox(es) in error (${errorPct.toFixed(0)}%)`);
    if (avgScore != null && avgScore < th.minScore) issues.push(`avg warmup score ${avgScore} < ${th.minScore}`);
    const warmOff = boxes.length - boxes.filter((m) => m.warmup_status === 1).length;
    if (warmOff > 0) issues.push(`${warmOff} with warmup off`);

    let state: BatchState;
    if (!boxes.length) state = "empty";
    else if (sendingCampaigns.length) state = "sending";
    else if (errorPct > th.maxErrorPct) state = "attention";
    else if (ready / boxes.length >= 0.8) state = "ready";
    else if (avgScore != null && avgScore < th.minScore && (medianDays ?? 0) >= th.minDays) state = "attention";
    else state = "warming";

    return {
      id,
      label,
      tag,
      total: boxes.length,
      active: boxes.filter((m) => m.status === 1).length,
      paused: boxes.filter((m) => m.status === 2).length,
      errors,
      warmupOn: boxes.filter((m) => m.warmup_status === 1).length,
      ready,
      avgScore,
      medianDays,
      daysToReady: medianDays != null && medianDays < th.minDays ? th.minDays - medianDays : null,
      capacity: boxes.filter((m) => m.status === 1).reduce((s, m) => s + (m.daily_limit ?? 0), 0),
      errorPct,
      campaigns,
      sendingCampaigns,
      state,
      issues,
    };
  };

  const rows = o.tags.map((t) => build(t.id, t.label, t, groups.get(t.id) ?? []));
  rows.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  if (untagged.length) rows.push(build(NO_BATCH, "(no batch)", null, untagged));
  return rows;
}

/** Batches to put into campaigns next: ready, healthiest first. */
export function readyToUse(stats: BatchStats[]): BatchStats[] {
  return stats
    .filter((s) => s.state === "ready" && s.tag)
    .sort((a, b) => (b.avgScore ?? 0) - (a.avgScore ?? 0) || b.ready - a.ready || (b.medianDays ?? 0) - (a.medianDays ?? 0));
}

/** Batches in use that should be rotated out (unhealthy while sending). */
export function rotateOut(stats: BatchStats[], th: Thresholds): BatchStats[] {
  return stats.filter(
    (s) => s.state === "sending" && s.tag && (s.errorPct > th.maxErrorPct || (s.avgScore != null && s.avgScore < th.minScore)),
  );
}

export const OP_RUNNING = ["queued", "running"];

export interface Op {
  id: string;
  action: string;
  status: string;
  total: number;
  done: number;
  failed: number;
  log: string[] | null;
  error: string | null;
}
