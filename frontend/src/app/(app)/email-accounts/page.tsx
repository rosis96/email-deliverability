"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Drawer,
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
import { date, dateTime, label, num } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useWorkspace } from "@/lib/workspace";
import {
  BATCH_STATE,
  DEFAULT_THRESHOLDS,
  NO_BATCH,
  OP_RUNNING,
  PROVIDER_LABEL,
  batchStats,
  warmupDays,
  type BatchStats,
  type BmMailbox,
  type BmOverview,
  type Op,
} from "@/lib/batches";

/* ---------------------------------- helpers --------------------------------- */

const DAY = 86_400_000;

/** One value if every mailbox agrees, a range if numbers differ, "Mixed" otherwise. */
function summarize<T extends string | number | boolean>(
  values: (T | null | undefined)[],
  fmt: (v: T) => string = (v) => String(v),
): { text: string; uniform: T | null } {
  const known = values.filter((v): v is T => v !== null && v !== undefined);
  if (!known.length) return { text: "—", uniform: null };
  const uniq = Array.from(new Set(known));
  if (uniq.length === 1) {
    const note = known.length < values.length ? ` (${values.length - known.length} unknown)` : "";
    return { text: fmt(uniq[0]) + note, uniform: uniq[0] };
  }
  if (uniq.every((v) => typeof v === "number")) {
    const ns = uniq as number[];
    return { text: `Mixed: ${fmt(Math.min(...ns) as T)} – ${fmt(Math.max(...ns) as T)}`, uniform: null };
  }
  return { text: `Mixed (${uniq.map((v) => fmt(v)).join(" / ")})`, uniform: null };
}

function boxesOf(o: BmOverview, id: string): BmMailbox[] {
  return id === NO_BATCH ? o.mailboxes.filter((m) => !m.tag_ids.length) : o.mailboxes.filter((m) => m.tag_ids.includes(id));
}

interface TagExtra {
  firstStart: string | null;
  lastStart: string | null;
  minDays: number | null;
  maxDays: number | null;
  minScore: number | null;
  maxScore: number | null;
}

function extras(boxes: BmMailbox[], now: number): TagExtra {
  const starts = boxes
    .map((m) => m.warmup_started_at)
    .filter((s): s is string => !!s && Number.isFinite(Date.parse(s)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  const days = boxes.map((m) => warmupDays(m, now)).filter((d): d is number => d != null);
  const scores = boxes.map((m) => m.warmup_score).filter((s): s is number => typeof s === "number");
  return {
    firstStart: starts[0] ?? null,
    lastStart: starts[starts.length - 1] ?? null,
    minDays: days.length ? Math.min(...days) : null,
    maxDays: days.length ? Math.max(...days) : null,
    minScore: scores.length ? Math.min(...scores) : null,
    maxScore: scores.length ? Math.max(...scores) : null,
  };
}

const daysAgo = (iso: string | null, now: number) =>
  iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / DAY)) : null;

/* ----------------------------------- page ----------------------------------- */

export default function DashboardPage() {
  const { user } = useAuth();
  const canEdit = !!user && user.role !== "viewer";

  const { workspaces, workspaceId: ws, current, loading: wsLoading, error: wsError } = useWorkspace();

  const [overview, setOverview] = useState<BmOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState<{ n: number; fresh: boolean }>({ n: 0, fresh: false });

  const [search, setSearch] = useState("");
  const [openTag, setOpenTag] = useState<string | null>(null);

  // Switching workspace (header switcher) closes the open tag and clears the search.
  const [shownWs, setShownWs] = useState(ws);
  if (ws !== shownWs) {
    setShownWs(ws);
    setOpenTag(null);
    setSearch("");
  }

  // Load the workspace's tags + per-tag mailbox stats (live from Instantly, cached 5 min server-side).
  useEffect(() => {
    if (!ws) return;
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.get<{ data: BmOverview }>(
          `/instantly/workspaces/${ws}/batch-overview${reload.fresh ? "?refresh=1" : ""}`,
        );
        if (!cancelled) setOverview(r.data);
      } catch (e) {
        if (!cancelled) {
          setOverview(null);
          setError(e instanceof ApiError ? e.message : "Failed to load batches");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [ws, reload]);

  const now = useMemo(() => (overview ? Date.parse(overview.fetched_at) || 0 : 0), [overview]);
  const stats = useMemo(() => (overview ? batchStats(overview, DEFAULT_THRESHOLDS, now) : []), [overview, now]);
  const extraById = useMemo(() => {
    const m = new Map<string, TagExtra>();
    if (overview) for (const s of stats) m.set(s.id, extras(boxesOf(overview, s.id), now));
    return m;
  }, [overview, stats, now]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? stats.filter((s) => s.label.toLowerCase().includes(q)) : stats;
  }, [stats, search]);

  const totals = useMemo(() => {
    const boxes = overview?.mailboxes ?? [];
    return {
      total: boxes.length,
      active: boxes.filter((m) => m.status === 1).length,
      paused: boxes.filter((m) => m.status === 2).length,
      errors: boxes.filter((m) => (m.status ?? 1) < 0 || (m.warmup_status ?? 0) < 0).length,
      tags: overview?.tags.length ?? 0,
    };
  }, [overview]);

  const refresh = () => setReload((r) => ({ n: r.n + 1, fresh: true }));
  const wsName = current?.name ?? "";
  const opened = stats.find((s) => s.id === openTag) ?? null;

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Pick a workspace to see its tags. Open a tag to see its mailbox count, warmup history and settings, and change every mailbox in it at once."
        actions={
          <div className="flex items-center gap-3">
            {overview && (
              <span className="hidden text-xs text-[var(--text-faint)] md:inline">
                {loading ? "Refreshing…" : `Updated ${dateTime(overview.fetched_at)}`}
              </span>
            )}
            <Button onClick={refresh} disabled={!ws || loading}>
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

      {wsLoading ? (
        <DashboardSkeleton />
      ) : workspaces.length === 0 ? (
        <EmptyState
          icon="integrations"
          title="No connected workspaces"
          hint="Connect an Instantly workspace under Integrations to see its tags here."
        />
      ) : loading && !overview ? (
        <div>
          <DashboardSkeleton />
          <p className="mt-3 text-center text-xs text-[var(--text-muted)]">
            Loading tags from Instantly. The first load can take about 15 seconds.
          </p>
        </div>
      ) : overview ? (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <StatCard label="Tags" value={num(totals.tags)} icon="tag" hint={wsName} />
            <StatCard label="Mailboxes" value={num(totals.total)} icon="mail" hint="Across every tag" />
            <StatCard
              label="Active"
              value={num(totals.active)}
              icon="play"
              tone="ok"
              hint={totals.total ? `${Math.round((totals.active / totals.total) * 100)}% of mailboxes` : undefined}
            />
            <StatCard label="Paused" value={num(totals.paused)} icon="pause" hint="Not sending" />
            <StatCard
              label="In error"
              value={num(totals.errors)}
              icon="problems"
              tone={totals.errors ? "bad" : undefined}
              hint={totals.errors ? "Need reconnecting or a fix" : "None, all healthy"}
            />
          </div>

          <div className="mb-3 flex items-center gap-2">
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]">
                <Icon name="search" size={15} />
              </span>
              <Input
                placeholder="Search tags…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-64 pl-8"
              />
            </div>
            <span className="ml-auto hidden text-xs text-[var(--text-muted)] sm:inline">
              {visible.length === stats.length ? `${num(stats.length)} tags` : `${num(visible.length)} of ${num(stats.length)} tags`} · click a tag to manage it
            </span>
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon="tag"
              title={search ? "No matching tags" : "No tags yet"}
              hint={search ? "No tag matches your search." : "Tag mailboxes in Instantly (or under Batches) to group them here."}
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Tag</Th>
                  <Th className="text-right">Mailboxes</Th>
                  <Th className="text-right">Active</Th>
                  <Th className="text-right">Paused</Th>
                  <Th className="text-right">Errors</Th>
                  <Th className="text-right">Warmup on</Th>
                  <Th className="text-right">Avg warmup score</Th>
                  <Th>Warming since</Th>
                  <Th className="text-right">Days warming</Th>
                  <Th className="text-right">Daily capacity</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => {
                  const x = extraById.get(s.id);
                  const st = BATCH_STATE[s.state];
                  return (
                    <tr
                      key={s.id}
                      onClick={() => setOpenTag(s.id)}
                      className="cursor-pointer transition-colors hover:bg-[var(--surface-2)]"
                    >
                      <Td className="font-medium">
                        <span className="inline-flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent-text)]">
                            <Icon name="tag" size={13} />
                          </span>
                          {s.label}
                        </span>
                      </Td>
                      <Td className="text-right tabular-nums">{num(s.total)}</Td>
                      <Td className="text-right tabular-nums text-[var(--ok)]">{num(s.active)}</Td>
                      <Td className="text-right tabular-nums">{s.paused ? num(s.paused) : "—"}</Td>
                      <Td className={`text-right tabular-nums ${s.errors ? "font-medium text-[var(--bad)]" : ""}`}>
                        {s.errors ? num(s.errors) : "—"}
                      </Td>
                      <Td className="text-right tabular-nums">
                        {num(s.warmupOn)}/{num(s.total)}
                      </Td>
                      <Td className="text-right">
                        <ScoreBar score={s.avgScore} />
                      </Td>
                      <Td className="text-[var(--text-muted)]">{date(x?.firstStart)}</Td>
                      <Td className="text-right tabular-nums">{s.medianDays != null ? `${s.medianDays}d` : "—"}</Td>
                      <Td className="text-right tabular-nums">{num(s.capacity)}/day</Td>
                      <Td>
                        <span title={st.hint}>
                          <Badge tone={st.tone}>{st.label}</Badge>
                        </span>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </>
      ) : null}

      {opened && overview && (
        <TagDrawer
          key={opened.id}
          ws={ws}
          wsName={wsName}
          stats={opened}
          extra={extraById.get(opened.id)!}
          boxes={boxesOf(overview, opened.id)}
          now={now}
          canEdit={canEdit}
          onClose={() => setOpenTag(null)}
          onApplied={refresh}
        />
      )}
    </div>
  );
}

/* -------------------------------- tag drawer -------------------------------- */

type Step = { action: string; value: string | null; label: string };
type StepState = Step & { op?: Op; error?: string };

const INCREMENT_OPTIONS = [
  { value: "disabled", label: "Disabled (full limit day one)" },
  { value: "0", label: "0" },
  { value: "1", label: "1 (suggested)" },
  { value: "2", label: "2" },
  { value: "3", label: "3" },
  { value: "4", label: "4 (max)" },
];

interface Form {
  daily_limit: string;
  sending_gap: string;
  enable_slow_ramp: string;
  warmup_limit: string;
  warmup_increment: string;
  warmup_reply_rate: string;
}

function TagDrawer({
  ws,
  wsName,
  stats: s,
  extra: x,
  boxes,
  now,
  canEdit,
  onClose,
  onApplied,
}: {
  ws: string;
  wsName: string;
  stats: BatchStats;
  extra: TagExtra;
  boxes: BmMailbox[];
  now: number;
  canEdit: boolean;
  onClose: () => void;
  onApplied: () => void;
}) {
  const cur = useMemo(
    () => ({
      daily_limit: summarize(boxes.map((m) => m.daily_limit)),
      sending_gap: summarize(boxes.map((m) => m.sending_gap), (v) => `${v} min`),
      enable_slow_ramp: summarize(boxes.map((m) => m.enable_slow_ramp), (v) => (v ? "On" : "Off")),
      warmup_limit: summarize(boxes.map((m) => m.warmup_limit)),
      warmup_increment: summarize(boxes.map((m) => m.warmup_increment)),
      warmup_reply_rate: summarize(boxes.map((m) => m.warmup_reply_rate), (v) => `${v}%`),
    }),
    [boxes],
  );

  const initial: Form = useMemo(
    () => ({
      daily_limit: cur.daily_limit.uniform?.toString() ?? "",
      sending_gap: cur.sending_gap.uniform?.toString() ?? "",
      enable_slow_ramp: cur.enable_slow_ramp.uniform == null ? "" : String(cur.enable_slow_ramp.uniform),
      warmup_limit: cur.warmup_limit.uniform?.toString() ?? "",
      warmup_increment: cur.warmup_increment.uniform?.toString() ?? "",
      warmup_reply_rate: cur.warmup_reply_rate.uniform?.toString() ?? "",
    }),
    [cur],
  );
  const [form, setForm] = useState<Form>(initial);
  const set = (k: keyof Form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const [pending, setPending] = useState<Step[] | null>(null); // awaiting confirmation
  const [steps, setSteps] = useState<StepState[]>([]);
  const [running, setRunning] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const providers = useMemo(() => {
    const c = new Map<string, number>();
    for (const m of boxes) {
      const k = PROVIDER_LABEL[String(m.provider_code)] ?? "Other";
      c.set(k, (c.get(k) ?? 0) + 1);
    }
    return Array.from(c.entries()).sort((a, b) => b[1] - a[1]);
  }, [boxes]);

  // Whole tag → filter by tag id on the server; the "(no batch)" group has no tag, so send its emails.
  const target = useMemo(
    () =>
      s.id === NO_BATCH
        ? { scope: "emails" as const, emails: boxes.map((m) => m.email) }
        : { scope: "filter" as const, filter: { tag_ids: s.id } },
    [s.id, boxes],
  );

  const changedSteps = (): Step[] => {
    const out: Step[] = [];
    const add = (k: keyof Form, action: string, text: string) => {
      if (form[k] !== "" && form[k] !== initial[k]) out.push({ action, value: form[k], label: `${text} → ${form[k]}` });
    };
    add("daily_limit", "daily_limit", "Daily sending limit");
    add("sending_gap", "sending_gap", "Sending gap (min)");
    if (form.enable_slow_ramp !== "" && form.enable_slow_ramp !== initial.enable_slow_ramp)
      out.push({
        action: "enable_slow_ramp",
        value: form.enable_slow_ramp,
        label: `Slow ramp → ${form.enable_slow_ramp === "true" ? "On" : "Off"}`,
      });
    add("warmup_limit", "warmup_limit", "Warmup daily limit");
    add("warmup_increment", "warmup_increment", "Warmup increase per day");
    add("warmup_reply_rate", "warmup_reply_rate", "Warmup reply rate %");
    return out;
  };

  const waitFor = useCallback(async (op: Op, onTick: (o: Op) => void): Promise<Op> => {
    let o = op;
    while (alive.current && OP_RUNNING.includes(o.status)) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        o = (await api.get<{ data: Op }>(`/mailbox-operations/${o.id}`)).data;
        onTick(o);
      } catch {
        /* keep polling */
      }
    }
    return o;
  }, []);

  // Run each change as one bulk operation, one after another (keeps Instantly rate limits happy).
  const runSteps = async (list: Step[]) => {
    setPending(null);
    setRunning(true);
    setSteps(list.map((x) => ({ ...x })));
    for (let i = 0; i < list.length && alive.current; i++) {
      const patch = (p: Partial<StepState>) =>
        setSteps((arr) => arr.map((st, j) => (j === i ? { ...st, ...p } : st)));
      try {
        const r = await api.post<{ data: Op }>(`/instantly/workspaces/${ws}/bulk`, {
          action: list[i].action,
          value: list[i].value,
          ...target,
          dry_run: false,
        });
        patch({ op: r.data });
        await waitFor(r.data, (o) => patch({ op: o }));
      } catch (e) {
        patch({ error: e instanceof ApiError ? e.message : "Failed" });
      }
    }
    if (alive.current) {
      setRunning(false);
      onApplied();
    }
  };

  const changes = changedSteps();
  const st = BATCH_STATE[s.state];

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <Icon name="tag" size={15} /> {s.label}
        </span>
      }
      subtitle={`${wsName} · ${num(s.total)} mailboxes`}
      actions={<Badge tone={st.tone}>{st.label}</Badge>}
      footer={
        <span className="text-[11px] text-[var(--text-faint)]">
          {canEdit
            ? "Changes apply to every mailbox in this tag, directly in Instantly · logged to Audit Logs"
            : "Read-only — your role can view but not edit."}
        </span>
      }
    >
      <div className="space-y-5">
        {/* Key numbers */}
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Mailboxes" value={num(s.total)} hint={`${num(s.active)} active · ${num(s.paused)} paused`} />
          <Stat
            label="Errors"
            value={num(s.errors)}
            tone={s.errors ? "bad" : undefined}
            hint={s.total ? `${s.errorPct.toFixed(0)}% of mailboxes` : undefined}
          />
          <Stat label="Warmup on" value={`${num(s.warmupOn)}/${num(s.total)}`} hint={`${num(s.ready)} ready to send`} />
          <Stat
            label="Avg warmup score"
            value={s.avgScore != null ? `${s.avgScore}%` : "—"}
            hint={x.minScore != null ? `Range ${x.minScore}% – ${x.maxScore}%` : undefined}
          />
          <Stat
            label="Warming since"
            value={date(x.firstStart)}
            hint={
              x.firstStart
                ? `${daysAgo(x.firstStart, now)} days ago${
                    x.lastStart && x.lastStart !== x.firstStart ? ` · newest started ${date(x.lastStart)}` : ""
                  }`
                : "No warmup start date"
            }
          />
          <Stat
            label="Days warming"
            value={s.medianDays != null ? `${s.medianDays} days` : "—"}
            hint={
              x.minDays != null
                ? `median · range ${x.minDays}–${x.maxDays} days${
                    s.daysToReady != null ? ` · ~${s.daysToReady} more to reach ${DEFAULT_THRESHOLDS.minDays}` : ""
                  }`
                : undefined
            }
          />
          <Stat label="Daily capacity" value={`${num(s.capacity)}/day`} hint="Sum of daily limits of active mailboxes" />
          <Stat label="Providers" value={providers.length ? providers[0][0] : "—"} hint={providers.map(([k, n]) => `${k} ${n}`).join(" · ")} />
        </div>

        {s.issues.length > 0 && (
          <div className="rounded-lg border border-[var(--warn)] bg-[var(--warn-bg)] px-3 py-2 text-sm text-[var(--warn)]">
            {s.issues.join(" · ")}
          </div>
        )}

        <Card className="p-4">
          <div className="mb-2 text-sm font-semibold">Campaigns using this tag</div>
          {s.campaigns.length === 0 ? (
            <div className="text-sm text-[var(--text-muted)]">Not used by any campaign.</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {s.campaigns.map((c) => (
                <Badge key={c.id} tone={c.sending ? "accent" : "neutral"}>
                  {c.name} · {c.status_label}
                </Badge>
              ))}
            </div>
          )}
        </Card>

        {/* Quick actions on the whole tag */}
        {canEdit && (
          <Card className="space-y-3 p-4">
            <div className="text-sm font-semibold">Quick actions — all {num(s.total)} mailboxes</div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={running || !s.total} onClick={() => setPending([{ action: "pause", value: null, label: "Pause all mailboxes" }])}>
                <Icon name="pause" size={14} /> Pause all
              </Button>
              <Button size="sm" disabled={running || !s.total} onClick={() => setPending([{ action: "resume", value: null, label: "Resume all mailboxes" }])}>
                <Icon name="play" size={14} /> Resume all
              </Button>
              <Button size="sm" disabled={running || !s.total} onClick={() => setPending([{ action: "warmup_on", value: null, label: "Turn warmup ON" }])}>
                <Icon name="flame" size={14} /> Warmup on
              </Button>
              <Button size="sm" disabled={running || !s.total} onClick={() => setPending([{ action: "warmup_off", value: null, label: "Turn warmup OFF" }])}>
                <Icon name="flame" size={14} /> Warmup off
              </Button>
            </div>
          </Card>
        )}

        {/* Settings for the whole tag */}
        <Card className="space-y-4 p-4">
          <div>
            <div className="text-sm font-semibold">Settings {canEdit ? "— edit to change all mailboxes in this tag" : ""}</div>
            <div className="text-xs text-[var(--text-muted)]">
              Shows the current value; “Mixed” means mailboxes in this tag differ. Only fields you change are sent.
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Daily sending limit" hint={`Current: ${cur.daily_limit.text}`}>
              <Input type="number" min={0} value={form.daily_limit} disabled={!canEdit || running} placeholder="Mixed" onChange={(e) => set("daily_limit", e.target.value)} />
            </Field>
            <Field label="Sending gap (minutes)" hint={`Current: ${cur.sending_gap.text}`}>
              <Input type="number" min={0} value={form.sending_gap} disabled={!canEdit || running} placeholder="Mixed" onChange={(e) => set("sending_gap", e.target.value)} />
            </Field>
            <Field label="Campaign slow ramp" hint={`Current: ${cur.enable_slow_ramp.text}`}>
              <Select value={form.enable_slow_ramp} disabled={!canEdit || running} onChange={(e) => set("enable_slow_ramp", e.target.value)}>
                <option value="">— keep —</option>
                <option value="true">On</option>
                <option value="false">Off</option>
              </Select>
            </Field>
            <Field label="Warmup daily limit" hint={`Current: ${cur.warmup_limit.text}`}>
              <Input type="number" min={0} value={form.warmup_limit} disabled={!canEdit || running} placeholder="Mixed" onChange={(e) => set("warmup_limit", e.target.value)} />
            </Field>
            <Field label="Warmup increase per day" hint={`Current: ${cur.warmup_increment.text}`}>
              <Select value={form.warmup_increment} disabled={!canEdit || running} onChange={(e) => set("warmup_increment", e.target.value)}>
                <option value="">— keep —</option>
                {INCREMENT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Warmup reply rate %" hint={`Current: ${cur.warmup_reply_rate.text}`}>
              <Input type="number" min={0} max={100} value={form.warmup_reply_rate} disabled={!canEdit || running} placeholder="Mixed" onChange={(e) => set("warmup_reply_rate", e.target.value)} />
            </Field>
          </div>
          {canEdit && (
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" disabled={running || !changes.length} onClick={() => setForm(initial)}>
                Reset
              </Button>
              <Button variant="primary" disabled={running || !changes.length || !s.total} onClick={() => setPending(changes)}>
                Apply {changes.length ? `${changes.length} change${changes.length > 1 ? "s" : ""}` : ""} to {num(s.total)} mailboxes
              </Button>
            </div>
          )}
        </Card>

        {/* Confirmation */}
        {pending && (
          <Card className="space-y-3 border-[var(--accent)] p-4">
            <div className="text-sm font-semibold">
              Change {num(s.total)} mailboxes in “{s.label}” directly in Instantly?
            </div>
            <ul className="list-disc pl-5 text-sm">
              {pending.map((p) => (
                <li key={p.action}>{p.label}</li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPending(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => runSteps(pending)}>
                Confirm
              </Button>
            </div>
          </Card>
        )}

        {/* Progress */}
        {steps.length > 0 && (
          <Card className="space-y-3 p-4">
            <div className="text-sm font-semibold">{running ? "Applying…" : "Last run"}</div>
            {steps.map((p) => (
              <div key={p.action} className="text-sm">
                <div className="flex items-center gap-2">
                  {p.error ? (
                    <Badge tone="bad">Failed</Badge>
                  ) : p.op ? (
                    <Badge
                      tone={
                        p.op.status === "completed"
                          ? "ok"
                          : p.op.status === "failed"
                            ? "bad"
                            : p.op.status === "completed_with_errors"
                              ? "warn"
                              : "info"
                      }
                    >
                      {label(p.op.status)}
                    </Badge>
                  ) : (
                    <Badge tone="neutral">Waiting</Badge>
                  )}
                  <span>{p.label}</span>
                  {p.op && (
                    <span className="ml-auto tabular-nums text-xs text-[var(--text-muted)]">
                      {num(p.op.done)}/{num(p.op.total)}
                      {p.op.failed ? ` · ${num(p.op.failed)} failed` : ""}
                    </span>
                  )}
                </div>
                {p.error && <div className="mt-1 text-xs text-[var(--bad)]">{p.error}</div>}
                {p.op?.error && <div className="mt-1 text-xs text-[var(--bad)]">{p.op.error}</div>}
              </div>
            ))}
            {!running && (
              <div className="text-[11px] text-[var(--text-faint)]">
                The tag list refreshes from Instantly after each run. Warmup on/off is processed by Instantly in the background and can take a minute to show.
              </div>
            )}
          </Card>
        )}
      </div>
    </Drawer>
  );
}

function Stat({ label: l, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "bad" }) {
  return (
    <div className="rounded-lg border border-[var(--border)] px-3 py-2.5">
      <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{l}</div>
      <div className={`mt-0.5 text-lg font-semibold tabular-nums ${tone === "bad" ? "text-[var(--bad)]" : ""}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-[var(--text-muted)]">{hint}</div>}
    </div>
  );
}

/* ------------------------------ small pieces -------------------------------- */

function ScoreBar({ score }: { score: number | null }) {
  if (score == null) return <span className="text-[var(--text-faint)]">—</span>;
  const tone = score >= 95 ? "var(--ok)" : score >= 85 ? "var(--warn)" : "var(--bad)";
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--surface-2)]">
        <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, score))}%`, background: tone }} />
      </span>
      <span className="w-9 text-right tabular-nums">{score}%</span>
    </span>
  );
}

function DashboardSkeleton() {
  return (
    <div>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="mt-3 h-7 w-20" />
            <Skeleton className="mt-2 h-3 w-24" />
          </Card>
        ))}
      </div>
      <Card className="divide-y divide-[var(--border)]">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="ml-auto h-4 w-12" />
            <Skeleton className="h-4 w-12" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-5 w-16" />
          </div>
        ))}
      </Card>
    </div>
  );
}
