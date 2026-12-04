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
import Link from "next/link";
import { useWorkspace } from "@/lib/workspace";
import { normalizeInputs, type PlanInputs, type PlanRow } from "@/lib/forecast";
import {
  HEALTH,
  MIN_SENDING_DAYS,
  RANGES,
  health,
  pct,
  planVsActual,
  rangeDates,
  totals,
  type CommitmentType,
  type DailyPerf,
  type Health,
  type Performance,
  type RangeKey,
  type Target,
  type Totals,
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
  const period = today.toISOString().slice(0, 7);
  const { start, end } = useMemo(() => rangeDates(range, today), [range, today]);

  // Month target (meetings are entered by the team) and the saved forecast plan.
  const [target, setTarget] = useState<{ ws: string; data: Target | null } | null>(null);
  const [plan, setPlan] = useState<{ ws: string; inputs: PlanInputs | null } | null>(null);
  useEffect(() => {
    if (!ws) return;
    let cancelled = false;
    api
      .get<{ data: Target }>(`/workspaces/${ws}/target?period=${period}`)
      .then((r) => !cancelled && setTarget({ ws, data: r.data }))
      .catch(() => !cancelled && setTarget({ ws, data: null }));
    api
      .get<{ data: PlanRow[] }>("/infrastructure/plans")
      .then((r) => {
        const row = r.data.find((p) => p.workspace_id === ws);
        if (!cancelled) setPlan({ ws, inputs: row?.inputs ? normalizeInputs(row.inputs) : null });
      })
      .catch(() => !cancelled && setPlan({ ws, inputs: null }));
    return () => {
      cancelled = true;
    };
  }, [ws, period]);
  const targetReady = target?.ws === ws;
  const h = useMemo(() => health(targetReady ? target!.data : null, today), [target, targetReady, today]);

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
          <TargetCard
            key={ws}
            ws={ws}
            wsName={current?.name ?? ""}
            canEdit={!isViewer}
            period={period}
            target={targetReady ? target!.data : null}
            loading={!targetReady}
            h={h}
            onSaved={(data) => setTarget({ ws, data })}
            opportunities={range === "this_month" ? t?.opportunities ?? null : null}
          />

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

              {range === "this_month" && plan?.ws === ws && (
                <PlanVsActual inputs={plan.inputs} t={t} target={targetReady ? target!.data : null} h={h} />
              )}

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
  period,
  target,
  loading,
  h,
  onSaved,
  opportunities,
}: {
  ws: string;
  wsName: string;
  canEdit: boolean;
  period: string;
  target: Target | null;
  loading: boolean;
  h: Health;
  onSaved: (t: Target) => void;
  opportunities: number | null;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ commitment: "", type: "booked" as CommitmentType, booked: "", attended: "", qualified: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const meta = HEALTH[h.key];
  const monthName = new Date(`${period}-01T00:00:00Z`).toLocaleString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const str = (v: number | null | undefined) => (v == null ? "" : String(v));
  const numOrNull = (v: string) => (v === "" ? null : Number(v));

  const startEdit = () => {
    setForm({
      commitment: str(target?.meeting_commitment),
      type: target?.commitment_type ?? "booked",
      booked: str(target?.booked_to_date),
      attended: str(target?.attended_to_date),
      qualified: str(target?.qualified_to_date),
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
        booked_to_date: numOrNull(form.booked),
        attended_to_date: numOrNull(form.attended),
        qualified_to_date: numOrNull(form.qualified),
        notes: form.notes || null,
      });
      onSaved(r.data);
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
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <Field label="Meeting commitment">
              <Input type="number" min={0} value={form.commitment} onChange={(e) => setForm({ ...form, commitment: e.target.value })} />
            </Field>
            <Field label="Commitment counts">
              <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as CommitmentType })}>
                <option value="booked">Booked meetings</option>
                <option value="attended">Attended meetings</option>
                <option value="qualified">Qualified meetings</option>
              </Select>
            </Field>
            <Field label="Notes">
              <Input value={form.notes} maxLength={2000} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
          <div>
            <div className="mb-2 text-xs font-medium text-[var(--text-muted)]">
              Meetings so far this month <span className="font-normal text-[var(--text-faint)]">— blank = not reported yet, 0 = none</span>
            </div>
            <div className="grid grid-cols-3 gap-4">
              {(["booked", "attended", "qualified"] as const).map((k) => (
                <Field key={k} label={`${k[0].toUpperCase()}${k.slice(1)}${form.type === k ? " (committed)" : ""}`}>
                  <Input type="number" min={0} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                </Field>
              ))}
            </div>
          </div>
          {msg?.tone === "bad" && <p className="text-xs text-[var(--bad)]">{msg.text}</p>}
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
            {target?.meeting_commitment ? (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
                {(["booked", "attended", "qualified"] as const).map((k) => (
                  <span key={k} className={target.commitment_type === k ? "font-medium text-[var(--text)]" : ""}>
                    {k[0].toUpperCase() + k.slice(1)} <span className="tabular-nums">{target[`${k}_to_date`] ?? "—"}</span>
                  </span>
                ))}
              </div>
            ) : null}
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

/* ------------------------------ plan vs actual ------------------------------ */

function PlanVsActual({ inputs, t, target, h }: { inputs: PlanInputs | null; t: Totals; target: Target | null; h: Health }) {
  if (!inputs) {
    return (
      <Card className="mb-5 flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <div className="text-sm font-semibold">Plan vs actual</div>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            No forecast plan is saved for this workspace yet. Save one in Infrastructure to see what was expected by today.
          </p>
        </div>
        <Link href="/infrastructure" className="text-sm font-medium text-[var(--accent-text)] hover:underline">
          Open Infrastructure →
        </Link>
      </Card>
    );
  }
  const rows = planVsActual(inputs, t, target, h);
  const fmt = (r: (typeof rows)[number], v: number | null) =>
    v == null ? "—" : r.kind === "rate" ? pct(v) : ["booked", "attended", "qualified"].includes(r.key) ? (Math.round(v * 10) / 10).toLocaleString() : num(Math.round(v));
  const signed = (r: (typeof rows)[number]) => {
    if (r.variance == null) return "—";
    const v = r.kind === "rate" ? Math.round(r.variance * 100) / 100 : Math.round(r.variance);
    const body = r.kind === "rate" ? `${Math.abs(v).toFixed(2)} pp` : Math.abs(v).toLocaleString();
    return `${v > 0 ? "+" : v < 0 ? "−" : ""}${body}${r.variancePct != null ? ` (${r.variancePct > 0 ? "+" : ""}${Math.round(r.variancePct)}%)` : ""}`;
  };

  return (
    <Card className="mb-5 overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] px-5 py-3">
        <div className="text-sm font-semibold">Plan vs actual · this month</div>
        <div className="text-xs text-[var(--text-muted)]">
          Plan = Infrastructure forecast at {inputs.selected_reply_rate}% · {h.elapsedDays} of {h.totalDays} sending days done
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
              <th className="px-5 py-2 font-medium">Metric</th>
              <th className="px-3 py-2 text-right font-medium">Month plan</th>
              <th className="px-3 py-2 text-right font-medium">Expected by today</th>
              <th className="px-3 py-2 text-right font-medium">Actual</th>
              <th className="px-3 py-2 text-right font-medium">Variance</th>
              <th className="px-5 py-2 text-right font-medium">Month-end at this pace</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const behind = r.variance != null && r.variance < 0 && (r.kind === "rate" ? r.variance < -0.05 : (r.variancePct ?? 0) < -15);
              const ahead = r.variance != null && r.variance > 0;
              return (
                <tr key={r.key} className="border-t border-[var(--border)]">
                  <td className="px-5 py-2">
                    <div className="font-medium">{r.label}</div>
                    {r.note && <div className="text-[11px] text-[var(--text-faint)]">{r.note}</div>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-[var(--text-muted)]">{fmt(r, r.plan)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.kind === "rate" ? "—" : fmt(r, r.expected)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                    {r.actual == null ? <span className="font-normal text-[var(--text-faint)]">Not reported</span> : fmt(r, r.actual)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right tabular-nums ${behind ? "text-[var(--bad)]" : ahead ? "text-[var(--ok)]" : "text-[var(--text-muted)]"}`}
                  >
                    {signed(r)}
                  </td>
                  <td className="px-5 py-2 text-right tabular-nums text-[var(--text-muted)]">{fmt(r, r.projected)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-[var(--border)] px-5 py-2 text-[11px] text-[var(--text-faint)]">
        Expected = month plan × sending days done ÷ sending days in the month (Mon–Fri). Rates compare against the plan itself, in
        percentage points. Month-end needs {MIN_SENDING_DAYS}+ sending days. Instantly figures include today so far.
      </p>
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
