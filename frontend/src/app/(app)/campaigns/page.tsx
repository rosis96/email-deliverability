"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  StatCard,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { Icon } from "@/components/icons";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateTime, num } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";
import {
  HEALTH,
  RANGES,
  health,
  pct,
  rangeDates,
  totals,
  type CommitmentType,
  type DailyPerf,
  type Performance,
  type RangeKey,
  type Target,
} from "@/lib/performance";

export default function CampaignsPage() {
  const { isViewer } = useAuth();
  const { workspaceId: ws, current, loading: wsLoading, error: wsError } = useWorkspace();

  const [range, setRange] = useState<RangeKey>("this_month");
  const [reload, setReload] = useState({ n: 0, fresh: false });
  const [perf, setPerf] = useState<Performance | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlySending, setOnlySending] = useState(false);

  const today = useMemo(() => new Date(), []);
  const { start, end } = useMemo(() => rangeDates(range, today), [range, today]);

  useEffect(() => {
    if (!ws) return;
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.get<{ data: Performance }>(
          `/instantly/workspaces/${ws}/performance?start=${start}&end=${end}${reload.fresh ? "&refresh=1" : ""}`,
        );
        if (!cancelled) setPerf(r.data);
      } catch (e) {
        if (!cancelled) {
          setPerf(null);
          setError(e instanceof ApiError ? e.message : "Failed to load campaign analytics");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [ws, start, end, reload]);

  const t = useMemo(() => (perf ? totals(perf.campaigns) : null), [perf]);
  const rows = useMemo(
    () => (perf ? (onlySending ? perf.campaigns.filter((c) => c.sending) : perf.campaigns) : []),
    [perf, onlySending],
  );

  return (
    <div>
      <PageHeader
        title="Campaigns"
        subtitle="Meeting commitment and health for the month, plus live campaign results from Instantly."
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-0.5 text-xs">
              {RANGES.map((r) => (
                <button
                  key={r.key}
                  onClick={() => setRange(r.key)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    range === r.key ? "bg-[var(--accent)] text-[var(--accent-fg)]" : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <Button onClick={() => setReload((r) => ({ n: r.n + 1, fresh: true }))} disabled={!ws || loading}>
              <Icon name="refresh" size={14} className={loading ? "animate-spin" : ""} /> Refresh
            </Button>
          </div>
        }
      />

      {(wsError || error) && (
        <div className="mb-4">
          <ErrorNote message={(wsError || error)!} />
        </div>
      )}

      {wsLoading ? null : !ws ? (
        <EmptyState icon="integrations" title="No connected workspaces" hint="Connect an Instantly workspace under Integrations first." />
      ) : (
        <>
          <TargetCard key={ws} ws={ws} wsName={current?.name ?? ""} canEdit={!isViewer} today={today} opportunities={range === "this_month" ? t?.opportunities ?? null : null} />

          {loading && !perf ? (
            <PerfSkeleton />
          ) : perf && t ? (
            <>
              <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Emails sent" value={num(t.sent)} icon="mail" hint={`${date(perf.start)} – ${date(perf.end)}`} />
                <StatCard label="New leads contacted" value={num(t.newContacted)} icon="workspaces" hint={`${num(t.sending)} campaigns sending`} />
                <StatCard label="Replies" value={num(t.replies)} icon="activity" hint="Unique, excluding auto-replies" />
                <StatCard label="Reply rate" value={pct(t.replyRate)} icon="health" tone="info" hint="Replies ÷ new leads contacted" />
                <StatCard label="Opportunities" value={num(t.opportunities)} icon="check" tone="ok" hint={t.oppPerReply != null ? `${pct(t.oppPerReply, 0)} of replies` : "Marked in Instantly"} />
                <StatCard
                  label="Bounce rate"
                  value={pct(t.bounceRate)}
                  icon="problems"
                  tone={t.bounceRate != null && t.bounceRate >= 3 ? "bad" : undefined}
                  hint={`${num(t.bounced)} bounced leads`}
                />
              </div>

              <div className="mb-5 grid gap-4 lg:grid-cols-2">
                <DailyChart title="Emails sent per day" daily={perf.daily} field="sent" />
                <DailyChart title="Replies per day" daily={perf.daily} field="replies" />
              </div>

              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-base font-semibold">Campaigns</h2>
                <label className="ml-auto flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <input type="checkbox" checked={onlySending} onChange={(e) => setOnlySending(e.target.checked)} />
                  Sending only
                </label>
                <span className="text-xs text-[var(--text-faint)]">
                  {loading ? "Refreshing…" : `Updated ${dateTime(perf.fetched_at)}`}
                </span>
              </div>

              {rows.length === 0 ? (
                <EmptyState icon="mail" title="No campaigns" hint={onlySending ? "No campaign is sending right now." : "This workspace has no campaigns in Instantly."} />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Campaign</Th>
                      <Th>Status</Th>
                      <Th className="text-right">Leads</Th>
                      <Th className="text-right">New contacted</Th>
                      <Th className="text-right">Sent</Th>
                      <Th className="text-right">Replies</Th>
                      <Th className="text-right">Reply rate</Th>
                      <Th className="text-right">Opportunities</Th>
                      <Th className="text-right">Bounced</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((c) => {
                      const rr = c.new_contacted ? ((c.replies ?? 0) / c.new_contacted) * 100 : null;
                      return (
                        <tr key={c.id} className="transition-colors hover:bg-[var(--surface-2)]">
                          <Td className="max-w-[22rem] truncate font-medium" >
                            <span title={c.name}>{c.name}</span>
                          </Td>
                          <Td>
                            <Badge tone={c.sending ? "ok" : c.status === 3 ? "neutral" : c.status === 2 ? "warn" : "neutral"}>{c.status_label}</Badge>
                          </Td>
                          <Td className="text-right tabular-nums">{num(c.leads)}</Td>
                          <Td className="text-right tabular-nums">{num(c.new_contacted)}</Td>
                          <Td className="text-right tabular-nums">{num(c.sent)}</Td>
                          <Td className="text-right tabular-nums">{num(c.replies)}</Td>
                          <Td className="text-right tabular-nums">{pct(rr)}</Td>
                          <Td className="text-right tabular-nums">{c.opportunities ? num(c.opportunities) : "—"}</Td>
                          <Td className="text-right tabular-nums">{c.bounced ? num(c.bounced) : "—"}</Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
              <p className="mt-2 text-[11px] text-[var(--text-faint)]">
                Sent, replies, opportunities and bounces are for the chosen dates. Leads is the campaign&apos;s total lead list. Instantly doesn&apos;t report booked meetings, so meetings come from the target above.
              </p>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

/* ------------------------------ target & health ----------------------------- */

const TYPE_LABEL: Record<CommitmentType, string> = { booked: "booked", attended: "attended", qualified: "qualified" };

function TargetCard({
  ws,
  wsName,
  canEdit,
  today,
  opportunities,
}: {
  ws: string;
  wsName: string;
  canEdit: boolean;
  today: Date;
  opportunities: number | null;
}) {
  const period = today.toISOString().slice(0, 7);
  const [target, setTarget] = useState<Target | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ commitment: "", type: "booked" as CommitmentType, delivered: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ data: Target }>(`/workspaces/${ws}/target?period=${period}`)
      .then((r) => !cancelled && setTarget(r.data))
      .catch(() => !cancelled && setTarget(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [ws, period]);

  const h = useMemo(() => health(target, today), [target, today]);
  const meta = HEALTH[h.key];
  const monthName = new Date(`${period}-01T00:00:00Z`).toLocaleString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });

  const startEdit = () => {
    setForm({
      commitment: target?.meeting_commitment?.toString() ?? "",
      type: target?.commitment_type ?? "booked",
      delivered: target?.meetings_to_date?.toString() ?? "",
      notes: target?.notes ?? "",
    });
    setMsg(null);
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const r = await api.put<{ message: string; data: Target }>(`/workspaces/${ws}/target`, {
        period,
        meeting_commitment: Number(form.commitment || 0),
        commitment_type: form.type,
        meetings_to_date: form.delivered === "" ? null : Number(form.delivered),
        notes: form.notes || null,
      });
      setTarget(r.data);
      setEditing(false);
      setMsg({ tone: "ok", text: r.message });
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof ApiError ? e.message : "Could not save the target." });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Card className="mb-5 p-5">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="mt-4 h-8 w-full" />
      </Card>
    );
  }

  const progress = h.commitment ? Math.min(100, ((h.delivered ?? 0) / h.commitment) * 100) : 0;
  const projectedPct = h.commitment && h.projected != null ? Math.min(100, (h.projected / h.commitment) * 100) : null;
  const barColor = meta.tone === "ok" ? "var(--ok)" : meta.tone === "warn" ? "var(--warn)" : meta.tone === "bad" ? "var(--bad)" : "var(--accent)";

  return (
    <Card className="mb-5 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-[var(--text-faint)]">
            {monthName} · meeting commitment
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-base font-semibold">{wsName}</span>
            <Badge tone={meta.tone}>{meta.label}</Badge>
          </div>
        </div>
        {canEdit && !editing && (
          <Button size="sm" onClick={startEdit}>
            {target?.meeting_commitment ? "Update numbers" : "Set target"}
          </Button>
        )}
      </div>

      {editing ? (
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Field label="Meeting commitment">
              <Input type="number" min={0} value={form.commitment} onChange={(e) => setForm({ ...form, commitment: e.target.value })} />
            </Field>
            <Field label="Counts">
              <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as CommitmentType })}>
                <option value="booked">Booked meetings</option>
                <option value="attended">Attended meetings</option>
                <option value="qualified">Qualified meetings</option>
              </Select>
            </Field>
            <Field label="Delivered so far" hint="Blank = not reported yet">
              <Input type="number" min={0} value={form.delivered} onChange={(e) => setForm({ ...form, delivered: e.target.value })} />
            </Field>
            <Field label="Notes">
              <Input value={form.notes} maxLength={2000} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} disabled={saving || form.commitment === ""}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 p-5 lg:grid-cols-[1fr_auto]">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <div>
                <span className="text-3xl font-semibold tracking-tight tabular-nums">{h.delivered ?? "—"}</span>
                <span className="text-sm text-[var(--text-muted)]">
                  {" "}
                  / {h.commitment ?? "—"} {TYPE_LABEL[target?.commitment_type ?? "booked"]} meetings
                </span>
              </div>
              {h.projected != null && (
                <div className="text-sm text-[var(--text-muted)]">
                  Projected <span className="font-semibold text-[var(--text)] tabular-nums">{Math.round(h.projected)}</span>
                  {h.pct != null && ` (${Math.round(h.pct)}%)`}
                </div>
              )}
            </div>
            {h.commitment ? (
              <div className="relative mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)]" title="Solid: delivered · faint: projected">
                {projectedPct != null && (
                  <div className="absolute inset-y-0 left-0 rounded-full opacity-25" style={{ width: `${projectedPct}%`, background: barColor }} />
                )}
                <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${progress}%`, background: barColor }} />
              </div>
            ) : null}
            <p className="mt-3 text-sm text-[var(--text-muted)]">{h.reason}</p>
            {msg && <p className={`mt-2 text-xs ${msg.tone === "ok" ? "text-[var(--ok)]" : "text-[var(--bad)]"}`}>{msg.text}</p>}
            {target?.notes && <p className="mt-2 text-xs text-[var(--text-faint)]">Note: {target.notes}</p>}
          </div>
          <div className="grid grid-cols-3 gap-3 text-sm lg:w-[22rem]">
            <MiniStat label="Sending days" value={`${h.elapsedDays}/${h.totalDays}`} hint="Mon–Fri" />
            <MiniStat label="Days left" value={String(h.remainingDays)} hint={h.neededPerDay != null ? `${h.neededPerDay.toFixed(1)}/day needed` : undefined} />
            <MiniStat label="Opportunities" value={opportunities != null ? num(opportunities) : "—"} hint="Instantly, this month" />
          </div>
        </div>
      )}
      {target?.updated_at && !editing && (
        <div className="border-t border-[var(--border)] px-5 py-2 text-[11px] text-[var(--text-faint)]">
          Last updated {dateTime(target.updated_at)}
          {target.updated_by ? ` by ${target.updated_by}` : ""}
        </div>
      )}
    </Card>
  );
}

function MiniStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg bg-[var(--surface-2)] px-3 py-2">
      <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{label}</div>
      <div className="mt-0.5 font-semibold tabular-nums">{value}</div>
      {hint && <div className="text-[10px] text-[var(--text-muted)]">{hint}</div>}
    </div>
  );
}

/* --------------------------------- chart ---------------------------------- */

/** Single-series daily bar chart: one hue, hover tooltip, table fallback. */
function DailyChart({ title, daily, field }: { title: string; daily: DailyPerf[]; field: "sent" | "replies" }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(1, ...daily.map((d) => d[field]));
  const total = daily.reduce((a, d) => a + d[field], 0);
  const h = 140;
  const ticks = [max, Math.round(max / 2), 0];
  const active = hover != null ? daily[hover] : null;

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{title}</div>
          <div className="text-xs text-[var(--text-muted)]">
            {active ? `${date(active.date)}: ${num(active[field])}` : `${num(total)} total · ${daily.length} days`}
          </div>
        </div>
        <button onClick={() => setAsTable((v) => !v)} className="text-xs text-[var(--text-muted)] hover:text-[var(--text)]">
          {asTable ? "Show chart" : "Show table"}
        </button>
      </div>
      {daily.length === 0 ? (
        <div className="flex h-[140px] items-center justify-center text-xs text-[var(--text-faint)]">No sending in this range</div>
      ) : asTable ? (
        <div className="max-h-[160px] overflow-y-auto text-xs">
          {daily.map((d) => (
            <div key={d.date} className="flex justify-between border-b border-[var(--border)] py-1">
              <span>{date(d.date)}</span>
              <span className="tabular-nums">{num(d[field])}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex gap-2">
          <div className="flex h-[140px] flex-col justify-between text-right text-[10px] tabular-nums text-[var(--text-faint)]">
            {ticks.map((t, i) => (
              <span key={i}>{num(t)}</span>
            ))}
          </div>
          <div className="relative flex-1" onMouseLeave={() => setHover(null)}>
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-[var(--border)]" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--border)]" />
            <div className="flex items-end gap-[2px] border-b border-[var(--border-strong)]" style={{ height: h }}>
              {daily.map((d, i) => (
                <div
                  key={d.date}
                  className="flex h-full flex-1 cursor-default items-end"
                  onMouseEnter={() => setHover(i)}
                  title={`${date(d.date)}: ${num(d[field])}`}
                >
                  <div
                    className="w-full rounded-t-[4px] transition-opacity"
                    style={{
                      height: `${(d[field] / max) * 100}%`,
                      minHeight: d[field] > 0 ? 2 : 0,
                      background: "var(--accent)",
                      opacity: hover == null || hover === i ? 1 : 0.45,
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-[var(--text-faint)]">
              <span>{date(daily[0].date)}</span>
              <span>{date(daily[daily.length - 1].date)}</span>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

function PerfSkeleton() {
  return (
    <div>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="mt-3 h-7 w-20" />
          </Card>
        ))}
      </div>
      <div className="mb-5 grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <Skeleton className="h-[170px] w-full" />
        </Card>
        <Card className="p-4">
          <Skeleton className="h-[170px] w-full" />
        </Card>
      </div>
    </div>
  );
}
