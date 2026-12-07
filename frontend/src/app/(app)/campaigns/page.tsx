"use client";

import { useEffect, useId, useMemo, useState } from "react";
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
  type PvaRow,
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

              {range === "this_month" && plan?.ws === ws ? (
                <PlanVsActual inputs={plan.inputs} t={t} target={targetReady ? target!.data : null} h={h} daily={perf.daily} />
              ) : (
                <div className="mb-5 grid gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 lg:grid-cols-2">
                  <AreaChart title="Total sent" daily={perf.daily} field="sent" />
                  <AreaChart title="Total replies" daily={perf.daily} field="replies" />
                </div>
              )}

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

const MEETING_KEYS = ["booked", "attended", "qualified"];
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function fmtVal(r: PvaRow, v: number | null, short = false): string {
  if (v == null) return "—";
  if (r.kind === "rate") return pct(v);
  if (MEETING_KEYS.includes(r.key)) return (Math.round(v * 10) / 10).toLocaleString();
  const n = Math.round(v);
  return short && Math.abs(n) >= 1000 ? compact.format(n) : num(n);
}

/** "−43.6% vs expected" for counts, "−0.12 pp vs plan" for rates. */
function varianceText(r: PvaRow): { text: string; tone: "ok" | "bad" | "muted" } | null {
  if (r.variance == null) return null;
  const behind = r.variance < 0 && (r.kind === "rate" ? r.variance < -0.05 : (r.variancePct ?? 0) < -15);
  const tone = behind ? "bad" : r.variance > 0 ? "ok" : "muted";
  if (r.kind === "rate") {
    const v = Math.round(r.variance * 100) / 100;
    return { text: `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} pp`, tone };
  }
  if (r.variancePct != null) {
    const v = Math.round(r.variancePct * 10) / 10;
    return { text: `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`, tone };
  }
  const v = Math.round(r.variance);
  return { text: `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString()}`, tone };
}

function PvaCard({ r }: { r: PvaRow }) {
  const v = varianceText(r);
  const toneCls = v?.tone === "bad" ? "text-[var(--bad)]" : v?.tone === "ok" ? "text-[var(--ok)]" : "text-[var(--text-muted)]";
  return (
    <div className="flex flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-center gap-1.5 text-sm text-[var(--text-muted)]">
        <span className="truncate">{r.label}</span>
        {r.note && (
          <span title={r.note} className="cursor-help text-[var(--text-faint)]">
            <Icon name="info" size={13} />
          </span>
        )}
      </div>

      {/* expected (top) */}
      <div className="mt-2 flex items-baseline justify-between gap-2 border-b border-dashed border-[var(--border)] pb-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-faint)]">
          {r.kind === "rate" ? "Planned" : "Expected"}
        </span>
        <span className="text-sm font-medium tabular-nums text-[var(--text-muted)]" title={fmtVal(r, r.expected)}>
          {fmtVal(r, r.expected, true)}
        </span>
      </div>

      {/* actual (below) */}
      <div className="mt-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-faint)]">Actual</div>
      {r.actual == null ? (
        <div className="mt-0.5 text-lg font-medium text-[var(--text-faint)]">Not reported</div>
      ) : (
        <div className="mt-0.5 text-[1.75rem] font-semibold leading-tight tracking-tight tabular-nums" title={fmtVal(r, r.actual)}>
          {fmtVal(r, r.actual, true)}
        </div>
      )}
      <div className="mt-1 text-xs">
        {v ? (
          <>
            <span className={`font-medium tabular-nums ${toneCls}`}>{v.text}</span>{" "}
            <span className="text-[var(--text-muted)]">vs {r.kind === "rate" ? "plan" : "expected"}</span>
          </>
        ) : (
          <span className="text-[var(--text-faint)]">—</span>
        )}
      </div>

      {r.kind === "count" && (
        <div className="mt-auto pt-2 text-[11px] text-[var(--text-faint)]">
          Month plan {fmtVal(r, r.plan, true)}
          {r.projected != null && <> · pace → {fmtVal(r, r.projected, true)}</>}
        </div>
      )}
    </div>
  );
}

function PlanVsActual({
  inputs,
  t,
  target,
  h,
  daily,
}: {
  inputs: PlanInputs | null;
  t: Totals;
  target: Target | null;
  h: Health;
  daily: DailyPerf[];
}) {
  const rows = inputs ? planVsActual(inputs, t, target, h) : [];
  const perDay = (key: string) => {
    const p = rows.find((r) => r.key === key)?.plan;
    return p != null && h.totalDays > 0 ? p / h.totalDays : null;
  };

  return (
    <section className="mb-5 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 px-1">
        <h2 className="text-lg font-semibold">Expected vs actual · this month</h2>
        {inputs ? (
          <span className="text-xs text-[var(--text-muted)]">
            Plan = Infrastructure forecast at {inputs.selected_reply_rate}% · {h.elapsedDays} of {h.totalDays} sending days done
          </span>
        ) : (
          <Link href="/infrastructure" className="text-sm font-medium text-[var(--accent-text)] hover:underline">
            Set a plan in Infrastructure →
          </Link>
        )}
      </div>

      {inputs ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
          {rows.map((r) => (
            <PvaCard key={r.key} r={r} />
          ))}
        </div>
      ) : (
        <p className="px-1 text-sm text-[var(--text-muted)]">
          No forecast plan is saved for this workspace yet, so there is nothing to compare against. Actual results are below.
        </p>
      )}

      <div className="mt-3 grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 lg:grid-cols-2">
        <AreaChart title="Total sent" daily={daily} field="sent" pace={perDay("emails")} />
        <AreaChart title="Total replies" daily={daily} field="replies" pace={perDay("replies")} />
      </div>

      {inputs && (
        <p className="mt-2 px-1 text-[11px] text-[var(--text-faint)]">
          Expected = month plan × sending days done ÷ sending days in the month (Mon–Fri). Rates compare against the plan in
          percentage points. Pace needs {MIN_SENDING_DAYS}+ sending days. Dashed chart line = plan per sending day. Instantly
          figures include today so far.
        </p>
      )}
    </section>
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

const shortDate = (s: string) => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
};

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/** Monotone cubic (Fritsch–Carlson): smooth, never overshoots below zero. */
function monotonePath(p: [number, number][]): string {
  const n = p.length;
  if (n === 0) return "";
  if (n === 1) return `M${p[0][0]},${p[0][1]}`;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = p[i + 1][0] - p[i][0];
    m[i] = (p[i + 1][1] - p[i][1]) / dx[i];
  }
  const t: number[] = new Array(n);
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const s = dx[i] / 3;
    d += ` C${p[i][0] + s},${p[i][1] + t[i] * s} ${p[i + 1][0] - s},${p[i + 1][1] - t[i + 1] * s} ${p[i + 1][0]},${p[i + 1][1]}`;
  }
  return d;
}

/** Single-series smooth area chart with crosshair tooltip, optional plan-pace line, table fallback. */
function AreaChart({
  title,
  daily,
  field,
  pace,
}: {
  title: string;
  daily: DailyPerf[];
  field: "sent" | "replies";
  pace?: number | null;
}) {
  const gid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const n = daily.length;
  const vals = daily.map((d) => d[field]);
  const total = vals.reduce((a, v) => a + v, 0);
  const max = niceMax(Math.max(1, ...vals, pace ?? 0));
  const W = 600;
  const H = 160;
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => H - (v / max) * H;
  const line = monotonePath(vals.map((v, i) => [x(i), y(v)]));
  const area = n > 1 ? `${line} L${x(n - 1)},${H} L${x(0)},${H} Z` : "";
  const active = hover ?? (n > 0 ? n - 1 : null);
  const labelIdx = n <= 1 ? [0] : Array.from(new Set(Array.from({ length: Math.min(6, n) }, (_, k) => Math.round((k * (n - 1)) / (Math.min(6, n) - 1)))));
  const paceLabel = pace != null ? (pace >= 10 ? num(Math.round(pace)) : (Math.round(pace * 10) / 10).toString()) : null;

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-block h-2 w-2 rounded-full bg-[var(--accent)]" />
          <span className="text-[var(--text-muted)]">{title}</span>
          <span className="font-semibold tabular-nums">{num(total)}</span>
        </div>
        {paceLabel && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
            <span className="inline-block w-4 border-t-2 border-dashed border-[var(--text-faint)]" />
            Plan pace {paceLabel}/sending day
          </div>
        )}
        <button onClick={() => setAsTable((v) => !v)} className="ml-auto text-xs text-[var(--text-muted)] hover:text-[var(--text)]">
          {asTable ? "Show chart" : "Show table"}
        </button>
      </div>

      {n === 0 ? (
        <div className="flex h-[160px] items-center justify-center text-xs text-[var(--text-faint)]">No sending in this range</div>
      ) : asTable ? (
        <div className="max-h-[180px] overflow-y-auto text-xs">
          {daily.map((d) => (
            <div key={d.date} className="flex justify-between border-b border-[var(--border)] py-1">
              <span>{shortDate(d.date)}</span>
              <span className="tabular-nums">{num(d[field])}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex gap-2">
          <div className="flex h-[160px] flex-col justify-between text-right text-[10px] tabular-nums text-[var(--text-faint)]">
            <span>{num(max)}</span>
            <span>0</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-[160px] cursor-crosshair" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                <defs>
                  <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0.25, 0.5, 0.75].map((f) => (
                  <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="var(--border)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
                ))}
                <line x1={0} x2={W} y1={H} y2={H} stroke="var(--border-strong)" vectorEffect="non-scaling-stroke" />
                {area && <path d={area} fill={`url(#${gid})`} />}
                {pace != null && (
                  <line
                    x1={0}
                    x2={W}
                    y1={y(pace)}
                    y2={y(pace)}
                    stroke="var(--text-faint)"
                    strokeWidth={1.5}
                    strokeDasharray="6 5"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              </svg>

              {active != null && (
                <>
                  {hover != null && (
                    <div className="pointer-events-none absolute inset-y-0 w-px bg-[var(--border-strong)]" style={{ left: `${(x(active) / W) * 100}%` }} />
                  )}
                  <div
                    className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--surface)] bg-[var(--accent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_20%,transparent)]"
                    style={{ left: `${(x(active) / W) * 100}%`, top: `${(y(vals[active]) / H) * 100}%` }}
                  />
                  {hover != null && (
                    <div
                      className="pointer-events-none absolute top-0 z-10 rounded-lg bg-[var(--text)] px-2.5 py-1.5 text-xs whitespace-nowrap text-[var(--surface)] shadow-lg"
                      style={{
                        left: `${(x(active) / W) * 100}%`,
                        transform: `translateX(${active > n / 2 ? "calc(-100% - 8px)" : "8px"})`,
                      }}
                    >
                      <div className="opacity-70">{shortDate(daily[active].date)}</div>
                      <div className="font-semibold tabular-nums">{num(vals[active])}</div>
                      {paceLabel && <div className="opacity-70">plan {paceLabel}/day</div>}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="relative mt-1.5 h-4 text-[10px] text-[var(--text-faint)]">
              {labelIdx.map((i, k) => (
                <span
                  key={i}
                  className="absolute whitespace-nowrap"
                  style={{
                    left: `${(x(i) / W) * 100}%`,
                    transform: k === 0 && n > 1 ? "none" : k === labelIdx.length - 1 && n > 1 ? "translateX(-100%)" : "translateX(-50%)",
                  }}
                >
                  {shortDate(daily[i].date)}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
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
