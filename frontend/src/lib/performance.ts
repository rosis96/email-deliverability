/**
 * Campaigns & performance (merged from Campaign OS). Pure helpers.
 *
 * Instantly gives sends, leads, replies, bounces and opportunities live.
 * It has no booked-meeting figure, so meetings delivered are entered by the
 * team on the workspace target, and health is projected from those.
 *
 * Health (Campaign OS thresholds):
 *   projected = meetings so far ÷ sending days elapsed × sending days in month
 *   On Track ≥ 100% · Needs Attention 85–99% · At Risk 65–84% · Critical < 65%
 *   Fewer than 5 elapsed sending days → Insufficient data.
 * Sending days are Mon–Fri (campaign schedules aren't read yet).
 */

export type CampaignPerf = {
  id: string;
  name: string;
  status: number | null;
  status_label: string;
  sending: boolean;
  leads: number | null;
  contacted: number | null;
  new_contacted: number | null;
  sent: number | null;
  replies: number | null;
  auto_replies: number | null;
  bounced: number | null;
  unsubscribed: number | null;
  completed: number | null;
  opportunities: number | null;
};

export type DailyPerf = {
  date: string;
  sent: number;
  contacted: number;
  new_contacted: number;
  replies: number;
  opportunities: number;
};

export type Performance = {
  start: string;
  end: string;
  campaigns: CampaignPerf[];
  daily: DailyPerf[];
  fetched_at: string;
};

export type CommitmentType = "booked" | "attended" | "qualified";

export type Target = {
  period: string; // YYYY-MM
  meeting_commitment: number | null;
  commitment_type: CommitmentType;
  meetings_to_date: number | null;
  notes: string | null;
  updated_at: string | null;
  updated_by: string | null;
};

export type HealthKey = "on_track" | "attention" | "at_risk" | "critical" | "insufficient" | "no_target" | "not_reported";

export const HEALTH: Record<HealthKey, { label: string; tone: "ok" | "warn" | "bad" | "info" | "neutral" }> = {
  on_track: { label: "On track", tone: "ok" },
  attention: { label: "Needs attention", tone: "warn" },
  at_risk: { label: "At risk", tone: "bad" },
  critical: { label: "Critical", tone: "bad" },
  insufficient: { label: "Insufficient data", tone: "neutral" },
  no_target: { label: "No target set", tone: "neutral" },
  not_reported: { label: "Meetings not reported", tone: "info" },
};

export const MIN_SENDING_DAYS = 5;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Mon–Fri days in [from, to] inclusive (UTC dates). */
export function weekdaysBetween(from: Date, to: Date): number {
  let n = 0;
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  while (d.getTime() <= end) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

export type Health = {
  key: HealthKey;
  reason: string;
  commitment: number | null;
  delivered: number | null;
  projected: number | null;
  pct: number | null;
  shortfall: number | null;
  totalDays: number;
  elapsedDays: number;
  remainingDays: number;
  neededPerDay: number | null;
};

/** Health for a month target as of `today` (elapsed = sending days up to yesterday). */
export function health(t: Target | null, today: Date): Health {
  const [y, m] = (t?.period ?? iso(today).slice(0, 7)).split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const last = new Date(Date.UTC(y, m, 0));
  const yesterday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1));
  const totalDays = weekdaysBetween(first, last);
  const elapsedDays = yesterday < first ? 0 : weekdaysBetween(first, yesterday < last ? yesterday : last);
  const remainingDays = Math.max(0, totalDays - elapsedDays);

  const base = { totalDays, elapsedDays, remainingDays };
  const commitment = t?.meeting_commitment ?? null;
  const delivered = t?.meetings_to_date ?? null;
  const empty = { projected: null, pct: null, shortfall: null, neededPerDay: null };

  if (!commitment) {
    return { key: "no_target", reason: "Set this month's meeting commitment to track health.", commitment, delivered, ...empty, ...base };
  }
  const neededPerDay =
    delivered != null && remainingDays > 0 ? Math.max(0, commitment - delivered) / remainingDays : null;
  if (delivered == null) {
    return { key: "not_reported", reason: "Enter the meetings delivered so far this month to project the result.", commitment, delivered, ...empty, ...base };
  }
  if (elapsedDays < MIN_SENDING_DAYS) {
    return {
      key: "insufficient",
      reason: `Only ${elapsedDays} sending day${elapsedDays === 1 ? "" : "s"} have passed; a projection needs at least ${MIN_SENDING_DAYS}.`,
      commitment,
      delivered,
      projected: null,
      pct: null,
      shortfall: null,
      neededPerDay,
      ...base,
    };
  }
  const projected = (delivered / elapsedDays) * totalDays;
  const pct = (projected / commitment) * 100;
  const key: HealthKey = pct >= 100 ? "on_track" : pct >= 85 ? "attention" : pct >= 65 ? "at_risk" : "critical";
  const shortfall = Math.max(0, commitment - projected);
  const reason =
    key === "on_track"
      ? `At the current pace (${(delivered / elapsedDays).toFixed(2)}/day) the month ends at about ${Math.round(projected)} of ${commitment} meetings.`
      : `Projected ${Math.round(projected)} of ${commitment} meetings (${Math.round(pct)}%). ${
          neededPerDay != null ? `Needs ${neededPerDay.toFixed(1)} per sending day for the remaining ${remainingDays} days.` : ""
        }`;
  return { key, reason, commitment, delivered, projected, pct, shortfall, neededPerDay, ...base };
}

/* --------------------------------- ranges --------------------------------- */

export type RangeKey = "this_month" | "last_month" | "last_7" | "last_30";

export const RANGES: { key: RangeKey; label: string }[] = [
  { key: "this_month", label: "This month" },
  { key: "last_7", label: "Last 7 days" },
  { key: "last_30", label: "Last 30 days" },
  { key: "last_month", label: "Last month" },
];

export function rangeDates(key: RangeKey, today: Date): { start: string; end: string } {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const d = today.getUTCDate();
  switch (key) {
    case "this_month":
      return { start: iso(new Date(Date.UTC(y, m, 1))), end: iso(today) };
    case "last_month":
      return { start: iso(new Date(Date.UTC(y, m - 1, 1))), end: iso(new Date(Date.UTC(y, m, 0))) };
    case "last_7":
      return { start: iso(new Date(Date.UTC(y, m, d - 6))), end: iso(today) };
    case "last_30":
      return { start: iso(new Date(Date.UTC(y, m, d - 29))), end: iso(today) };
  }
}

/* --------------------------------- totals --------------------------------- */

export function totals(campaigns: CampaignPerf[]) {
  const s = (k: keyof CampaignPerf) => campaigns.reduce((a, c) => a + (typeof c[k] === "number" ? (c[k] as number) : 0), 0);
  const sent = s("sent");
  const newContacted = s("new_contacted");
  const contacted = s("contacted");
  const replies = s("replies");
  const bounced = s("bounced");
  const opportunities = s("opportunities");
  // Always Σ numerators ÷ Σ denominators, never an average of rates.
  return {
    sending: campaigns.filter((c) => c.sending).length,
    sent,
    newContacted,
    contacted,
    replies,
    bounced,
    opportunities,
    replyRate: newContacted > 0 ? (replies / newContacted) * 100 : null,
    bounceRate: contacted > 0 ? (bounced / contacted) * 100 : null,
    oppPerReply: replies > 0 ? (opportunities / replies) * 100 : null,
  };
}

export const pct = (v: number | null, dp = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)}%`);
