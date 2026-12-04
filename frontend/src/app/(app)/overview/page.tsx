"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, EmptyState, ErrorNote, PageHeader, Skeleton, StatCard, Table, Td, Th } from "@/components/ui";
import { Icon } from "@/components/icons";
import { api, ApiError } from "@/lib/api";
import { dateTime, num } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";
import { normalizeInputs, scenario, type PlanInputs } from "@/lib/forecast";
import { HEALTH, HEALTH_ORDER, derive, health, pct, type Health, type Sums, type Target, type Totals } from "@/lib/performance";

/**
 * All workspaces at a glance (Campaign OS's master dashboard): each
 * workspace's meeting commitment, delivered vs expected-by-today, projection
 * and health, next to this month's live Instantly results.
 */

type ApiRow = {
  workspace_id: string;
  name: string | null;
  code: string | null;
  target: Target;
  plan: Partial<PlanInputs> | null;
  totals: Sums | null;
  error: string | null;
};
type Overview = { period: string; start: string; end: string; workspaces: ApiRow[]; fetched_at: string };

type Row = ApiRow & {
  h: Health;
  t: Totals | null;
  expectedMeetings: number | null;
  emailsExpected: number | null;
};

export default function OverviewPage() {
  const router = useRouter();
  const { setWorkspaceId } = useWorkspace();
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState({ n: 0, fresh: false });
  const today = useMemo(() => new Date(), []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.get<{ data: Overview }>(`/performance/overview${reload.fresh ? "?refresh=1" : ""}`);
        if (!cancelled) setData(r.data);
      } catch (e) {
        if (!cancelled) setError(e instanceof ApiError ? e.message : "Failed to load the overview");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    return data.workspaces
      .map((w) => {
        const h = health(w.target, today);
        const frac = h.totalDays > 0 ? h.elapsedDays / h.totalDays : 0;
        const plan = w.plan ? normalizeInputs(w.plan) : null;
        return {
          ...w,
          h,
          t: w.totals ? derive(w.totals) : null,
          expectedMeetings: h.commitment ? h.commitment * frac : null,
          emailsExpected: plan ? scenario(plan, plan.selected_reply_rate).emails * frac : null,
        };
      })
      .sort((a, b) => HEALTH_ORDER.indexOf(a.h.key) - HEALTH_ORDER.indexOf(b.h.key) || (a.name ?? "").localeCompare(b.name ?? ""));
  }, [data, today]);

  const k = useMemo(() => {
    const sum = (f: (r: Row) => number | null | undefined) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);
    const all = derive({
      sending: sum((r) => r.totals?.sending),
      sent: sum((r) => r.totals?.sent),
      new_contacted: sum((r) => r.totals?.new_contacted),
      contacted: sum((r) => r.totals?.contacted),
      replies: sum((r) => r.totals?.replies),
      bounced: sum((r) => r.totals?.bounced),
      opportunities: sum((r) => r.totals?.opportunities),
    });
    const withTarget = rows.filter((r) => r.h.commitment);
    const projectable = withTarget.filter((r) => r.h.projected != null);
    return {
      all,
      atRisk: rows.filter((r) => r.h.key === "at_risk" || r.h.key === "critical").length,
      commitment: sum((r) => r.h.commitment),
      delivered: sum((r) => r.h.delivered),
      projected: projectable.length ? sum((r) => r.h.projected) : null,
      projectedOf: projectable.length,
      withTarget: withTarget.length,
      notReported: rows.filter((r) => r.h.key === "not_reported").length,
    };
  }, [rows]);

  const monthName = today.toLocaleString(undefined, { month: "long", year: "numeric" });

  const open = (id: string) => {
    setWorkspaceId(id);
    router.push("/campaigns");
  };

  const exportCsv = () => {
    const head = ["Workspace", "Code", "Health", "Reason", "Commitment", "Counts", "Delivered", "Expected by today", "Projected", "Shortfall",
      "Emails sent", "Emails expected", "New leads contacted", "Replies", "Reply rate %", "Opportunities", "Error"];
    const r1 = (v: number | null | undefined) => (v == null ? "" : String(Math.round(v * 10) / 10));
    const lines = rows.map((r) => [r.name ?? "", r.code ?? "", HEALTH[r.h.key].label, r.h.reason, r1(r.h.commitment), r.target.commitment_type,
      r1(r.h.delivered), r1(r.expectedMeetings), r1(r.h.projected), r1(r.h.shortfall), r1(r.t?.sent), r1(r.emailsExpected),
      r1(r.t?.newContacted), r1(r.t?.replies), r.t?.replyRate == null ? "" : r.t.replyRate.toFixed(2), r1(r.t?.opportunities), r.error ?? ""]);
    const csv = [head, ...lines].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `workspaces-${data?.period ?? "month"}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div>
      <PageHeader
        title="All workspaces"
        subtitle={`${monthName}: meeting commitments against what's delivered and projected, with live Instantly results.`}
        actions={
          <div className="flex items-center gap-2">
            <Button onClick={exportCsv} disabled={!rows.length}>
              <Icon name="download" size={14} /> CSV
            </Button>
            <Button onClick={() => setReload((r) => ({ n: r.n + 1, fresh: true }))} disabled={loading}>
              <Icon name="refresh" size={14} className={loading ? "animate-spin" : ""} /> Refresh
            </Button>
          </div>
        }
      />

      {error && (
        <div className="mb-4">
          <ErrorNote message={error} />
        </div>
      )}

      {loading && !data ? (
        <OverviewSkeleton />
      ) : data && !rows.length ? (
        <EmptyState icon="integrations" title="No connected workspaces" hint="Connect an Instantly workspace under Integrations first." />
      ) : data ? (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="At risk or critical"
              value={`${k.atRisk}`}
              icon="problems"
              tone={k.atRisk ? "bad" : "ok"}
              hint={`of ${rows.length} workspaces`}
            />
            <StatCard
              label="Meetings delivered"
              value={num(k.delivered)}
              icon="check"
              hint={k.withTarget ? `of ${num(k.commitment)} committed` : "No targets set"}
            />
            <StatCard
              label="Projected meetings"
              value={k.projected == null ? "—" : num(Math.round(k.projected))}
              icon="activity"
              tone="info"
              hint={k.projected == null ? "Needs 5+ sending days and reported meetings" : `${k.projectedOf} of ${k.withTarget} workspaces projected`}
            />
            <StatCard label="Emails sent" value={num(k.all.sent)} icon="mail" hint={`${num(k.all.sending)} campaigns sending`} />
            <StatCard label="Reply rate" value={pct(k.all.replyRate)} icon="health" hint={`${num(k.all.replies)} replies`} />
            <StatCard label="Opportunities" value={num(k.all.opportunities)} icon="check" tone="ok" hint="Positive replies in Instantly" />
          </div>

          {k.notReported > 0 && (
            <p className="mb-3 text-xs text-[var(--text-muted)]">
              {k.notReported} workspace{k.notReported === 1 ? " has" : "s have"} a commitment but no meetings reported yet — open the workspace to
              enter them.
            </p>
          )}

          <Table>
            <thead>
              <tr>
                <Th>Workspace</Th>
                <Th>Health</Th>
                <Th className="text-right">Commitment</Th>
                <Th className="text-right">Delivered</Th>
                <Th className="text-right">Expected by today</Th>
                <Th className="text-right">Projected</Th>
                <Th className="text-right">Shortfall</Th>
                <Th className="text-right">Emails sent</Th>
                <Th className="text-right">Reply rate</Th>
                <Th className="text-right">Opportunities</Th>
                <Th>{""}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const meta = HEALTH[r.h.key];
                const emailPace = r.t && r.emailsExpected ? (r.t.sent / r.emailsExpected) * 100 : null;
                return (
                  <tr
                    key={r.workspace_id}
                    onClick={() => open(r.workspace_id)}
                    className="cursor-pointer transition-colors hover:bg-[var(--surface-2)]"
                  >
                    <Td className="font-medium">
                      {r.name ?? r.workspace_id}
                      {r.code && <span className="ml-1.5 text-xs font-normal text-[var(--text-faint)]">{r.code}</span>}
                    </Td>
                    <Td>
                      <span title={r.h.reason}>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </span>
                    </Td>
                    <Td className="text-right tabular-nums">
                      {r.h.commitment ? (
                        <>
                          {num(r.h.commitment)} <span className="text-xs text-[var(--text-faint)]">{r.target.commitment_type}</span>
                        </>
                      ) : (
                        <span className="text-[var(--text-faint)]">Not set</span>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">{r.h.delivered ?? "—"}</Td>
                    <Td className="text-right tabular-nums">{r.expectedMeetings == null ? "—" : r.expectedMeetings.toFixed(1)}</Td>
                    <Td className="text-right tabular-nums">
                      {r.h.projected == null ? "—" : Math.round(r.h.projected)}
                      {r.h.pct != null && <span className="ml-1 text-xs text-[var(--text-faint)]">{Math.round(r.h.pct)}%</span>}
                    </Td>
                    <Td className={`text-right tabular-nums ${r.h.shortfall ? "text-[var(--bad)]" : ""}`}>
                      {r.h.shortfall == null ? "—" : r.h.shortfall > 0 ? r.h.shortfall.toFixed(1) : "0"}
                    </Td>
                    {r.error ? (
                      <Td className="text-right text-xs text-[var(--bad)]" colSpan={3}>
                        <span title={r.error}>Instantly unavailable</span>
                      </Td>
                    ) : (
                      <>
                        <Td className="text-right tabular-nums">
                          {num(r.t?.sent)}
                          {emailPace != null && (
                            <div className={`text-[11px] ${emailPace < 85 ? "text-[var(--bad)]" : "text-[var(--text-faint)]"}`}>
                              {Math.round(emailPace)}% of plan
                            </div>
                          )}
                        </Td>
                        <Td className="text-right tabular-nums">{pct(r.t?.replyRate ?? null)}</Td>
                        <Td className="text-right tabular-nums">{num(r.t?.opportunities)}</Td>
                      </>
                    )}
                    <Td className="text-right text-[var(--text-faint)]">
                      <Icon name="chevron" size={14} />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <p className="mt-2 text-[11px] text-[var(--text-faint)]">
            Meetings are entered by the team on each workspace&apos;s Campaigns page; everything else is live from Instantly this month.
            Expected by today = commitment × sending days done ÷ sending days in the month (Mon–Fri). &quot;% of plan&quot; compares emails
            sent with the Infrastructure forecast. Updated {dateTime(data.fetched_at)}.
          </p>
        </>
      ) : null}
    </div>
  );
}

function OverviewSkeleton() {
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
      <Card className="p-4">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="mb-3 h-6 w-full" />
        ))}
      </Card>
    </div>
  );
}
