"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Select, Spinner, StatCard, Table, Tabs, Td, Th, Toggle } from "@/components/ui";
import { Icon } from "@/components/icons";
import { api, ApiError } from "@/lib/api";
import { dateTime, label as labelize, num } from "@/lib/format";
import {
  BATCH_STATE,
  DEFAULT_THRESHOLDS,
  MAILBOX_STATE,
  NO_BATCH,
  OP_RUNNING,
  PROVIDER_LABEL,
  STATUS_LABEL,
  batchStats,
  mailboxState,
  readyToUse,
  rotateOut,
  warmupDays,
  type BatchStats,
  type BmOverview,
  type MailboxState,
  type Op,
  type Thresholds,
} from "@/lib/batches";

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : fallback);

/**
 * Live batch manager for one workspace: which batch to use next, batch-filtered
 * mailbox list, campaign rotation and tag management — all read from and
 * written to that workspace's Instantly API.
 */
export function BatchManager({ workspaceId, canEdit }: { workspaceId: string; canEdit: boolean }) {
  const [data, setData] = useState<BmOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [refresh, setRefresh] = useState(false);
  const [tab, setTab] = useState("batches");
  const [th, setTh] = useState<Thresholds>(DEFAULT_THRESHOLDS);
  const [batchFilter, setBatchFilter] = useState("");
  const [rotation, setRotation] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.get<{ data: BmOverview }>(
          `/instantly/workspaces/${workspaceId}/batch-overview${refresh ? "?refresh=1" : ""}`,
        );
        if (!cancelled) setData(r.data);
      } catch (e) {
        if (!cancelled) setError(errMsg(e, "Could not load batches from Instantly"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [workspaceId, tick, refresh]);

  const reload = useCallback(() => {
    setRefresh(true);
    setTick((t) => t + 1);
  }, []);

  const stats = useMemo(() => (data ? batchStats(data, th) : []), [data, th]);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorNote message={error} />;
  if (!data) return null;

  const openMailboxes = (batchId: string) => {
    setBatchFilter(batchId);
    setTab("mailboxes");
  };
  const planRotation = (from: string, to: string) => {
    setRotation({ from, to });
    setTab("rotation");
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          tabs={[
            { id: "batches", label: "Batches — which to use" },
            { id: "mailboxes", label: `Mailboxes (${num(data.mailboxes.length)})` },
            { id: "rotation", label: "Rotation" },
            { id: "tags", label: `Tag management (${data.tags.length})` },
          ]}
          active={tab}
          onChange={setTab}
        />
        <div className="flex items-center gap-2 text-xs text-[var(--text-faint)]">
          Live from Instantly · {dateTime(data.fetched_at)}
          <Button size="sm" onClick={reload} disabled={loading}>
            <Icon name="refresh" size={13} />
            {loading ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
      </div>
      {error && <ErrorNote message={error} />}

      {tab === "batches" && (
        <BatchesTab stats={stats} th={th} setTh={setTh} onOpen={openMailboxes} onRotate={planRotation} canEdit={canEdit} />
      )}
      {tab === "mailboxes" && (
        <MailboxesTab
          data={data}
          th={th}
          batch={batchFilter}
          setBatch={setBatchFilter}
          canEdit={canEdit}
          workspaceId={workspaceId}
          onDone={reload}
        />
      )}
      {tab === "rotation" && (
        <RotationTab
          key={rotation ? `${rotation.from}-${rotation.to}` : "new"}
          data={data}
          stats={stats}
          initial={rotation}
          canEdit={canEdit}
          workspaceId={workspaceId}
          onDone={reload}
        />
      )}
      {tab === "tags" && (
        <TagsTab data={data} stats={stats} canEdit={canEdit} workspaceId={workspaceId} onChanged={reload} onOpen={openMailboxes} />
      )}
    </div>
  );
}

/* ------------------------------- Batches tab ------------------------------ */

function BatchesTab({
  stats,
  th,
  setTh,
  onOpen,
  onRotate,
  canEdit,
}: {
  stats: BatchStats[];
  th: Thresholds;
  setTh: (t: Thresholds) => void;
  onOpen: (id: string) => void;
  onRotate: (from: string, to: string) => void;
  canEdit: boolean;
}) {
  const next = readyToUse(stats);
  const out = rotateOut(stats, th);
  const count = (s: string) => stats.filter((b) => b.state === s).length;
  const tagged = stats.filter((s) => s.tag);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Batches" value={num(tagged.length)} />
        <StatCard label="In use" value={num(count("sending"))} hint="in a sending campaign" />
        <StatCard label="Ready to use" value={num(count("ready"))} tone="ok" />
        <StatCard label="Warming" value={num(count("warming"))} tone="info" />
        <StatCard label="Needs attention" value={num(count("attention"))} tone={count("attention") ? "bad" : undefined} />
      </div>

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <div className="text-sm font-semibold">Readiness rules</div>
            <div className="text-xs text-[var(--text-muted)]">
              A mailbox is ready after this many warmup days at this score. A batch is ready when ≥80% of its mailboxes are.
            </div>
          </div>
          <Field label="Min warmup days">
            <Input type="number" min={0} className="w-24" value={th.minDays} onChange={(e) => setTh({ ...th, minDays: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Min warmup score">
            <Input type="number" min={0} max={100} className="w-24" value={th.minScore} onChange={(e) => setTh({ ...th, minScore: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Max error %">
            <Input type="number" min={0} max={100} className="w-24" value={th.maxErrorPct} onChange={(e) => setTh({ ...th, maxErrorPct: Number(e.target.value) || 0 })} />
          </Field>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg bg-[var(--ok-bg)] p-3">
            <div className="mb-2 text-sm font-semibold text-[var(--ok)]">Use next</div>
            {next.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No batch is ready yet. Batches still warming are listed below with days to go.</p>
            ) : (
              <ol className="space-y-1.5 text-sm">
                {next.slice(0, 5).map((b, i) => (
                  <li key={b.id} className="flex items-center justify-between gap-2">
                    <button className="truncate text-left font-medium hover:underline" onClick={() => onOpen(b.id)}>
                      {i + 1}. {b.label}
                    </button>
                    <span className="shrink-0 text-xs text-[var(--text-muted)] tabular-nums">
                      {b.ready}/{b.total} ready · score {b.avgScore ?? "—"} · {num(b.capacity)}/day
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div className="rounded-lg bg-[var(--bad-bg)] p-3">
            <div className="mb-2 text-sm font-semibold text-[var(--bad)]">Rotate out</div>
            {out.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Every batch in a sending campaign is healthy.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {out.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">
                      <span className="font-medium">{b.label}</span>{" "}
                      <span className="text-xs text-[var(--text-muted)]">{b.issues.join(" · ")}</span>
                    </span>
                    {canEdit && next[0] && (
                      <Button size="sm" onClick={() => onRotate(b.id, next[0].id)}>
                        Swap for {next[0].label}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      {stats.length === 0 ? (
        <EmptyState title="No batches yet" hint="Create a tag under Tag management, then move mailboxes into it." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Batch</Th>
              <Th>State</Th>
              <Th>Mailboxes</Th>
              <Th>Ready</Th>
              <Th>Errors</Th>
              <Th>Warmup on</Th>
              <Th>Avg score</Th>
              <Th>Warmup age</Th>
              <Th>Capacity/day</Th>
              <Th>Campaigns</Th>
            </tr>
          </thead>
          <tbody>
            {stats.map((b) => (
              <tr key={b.id} onClick={() => onOpen(b.id)} className="cursor-pointer hover:bg-[var(--surface-2)]">
                <Td className="font-medium">{b.label}</Td>
                <Td>
                  <span title={b.issues.join(" · ") || BATCH_STATE[b.state].hint}>
                    <Badge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</Badge>
                  </span>
                </Td>
                <Td className="tabular-nums">{num(b.total)}</Td>
                <Td className="tabular-nums">{num(b.ready)}</Td>
                <Td className={`tabular-nums ${b.errors ? "text-[var(--bad)]" : ""}`}>{num(b.errors)}</Td>
                <Td className="tabular-nums">{num(b.warmupOn)}</Td>
                <Td className="tabular-nums">{b.avgScore ?? "—"}</Td>
                <Td className="tabular-nums text-[var(--text-muted)]">
                  {b.medianDays != null ? `${b.medianDays}d` : "—"}
                  {b.daysToReady != null && <span className="text-[var(--info)]"> · {b.daysToReady}d to go</span>}
                </Td>
                <Td className="tabular-nums">{num(b.capacity)}</Td>
                <Td>
                  <div className="flex max-w-[260px] flex-wrap gap-1">
                    {b.campaigns.length === 0 ? (
                      <span className="text-[var(--text-faint)]">—</span>
                    ) : (
                      b.campaigns.map((c) => (
                        <Badge key={c.id} tone={c.sending ? "accent" : "neutral"}>
                          {c.name}
                        </Badge>
                      ))
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

/* ------------------------------ Mailboxes tab ----------------------------- */

const PAGE = 200;

function MailboxesTab({
  data,
  th,
  batch,
  setBatch,
  canEdit,
  workspaceId,
  onDone,
}: {
  data: BmOverview;
  th: Thresholds;
  batch: string;
  setBatch: (b: string) => void;
  canEdit: boolean;
  workspaceId: string;
  onDone: () => void;
}) {
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [status, setStatus] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [target, setTarget] = useState("");
  const [exclusive, setExclusive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [op, setOp] = useState<Op | null>(null);

  const tagLabel = useMemo(() => new Map(data.tags.map((t) => [t.id, t.label])), [data.tags]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.mailboxes
      .map((m) => ({ m, st: mailboxState(m, th) }))
      .filter(({ m, st }) => {
        if (batch === NO_BATCH ? m.tag_ids.length > 0 : batch && !m.tag_ids.includes(batch)) return false;
        if (state && st !== state) return false;
        if (status && String(m.status) !== status) return false;
        return !q || m.email.toLowerCase().includes(q);
      });
  }, [data.mailboxes, th, batch, state, status, search]);

  const chosen = rows.filter(({ m }) => selected[m.email]).map(({ m }) => m.email);
  const allChosen = rows.length > 0 && chosen.length === rows.length;
  const running = !!op && OP_RUNNING.includes(op.status);

  const move = async (removeOnly: boolean) => {
    const toLabel = removeOnly ? null : tagLabel.get(target);
    const what = removeOnly
      ? `Remove ${chosen.length} mailbox(es) from ALL batches?`
      : `Move ${chosen.length} mailbox(es) into “${toLabel}”${exclusive ? " and out of every other batch" : ""}?`;
    if (!window.confirm(`${what}\n\nThis changes tags directly in Instantly.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post<{ message: string; data: Op }>(`/instantly/workspaces/${workspaceId}/batches/move`, {
        emails: chosen,
        to_tag_id: removeOnly ? null : target,
        exclusive: removeOnly ? true : exclusive,
      });
      setMsg(r.message);
      setOp(r.data);
      setSelected({});
    } catch (e) {
      setMsg(errMsg(e, "Move failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={batch} onChange={(e) => { setBatch(e.target.value); setShown(PAGE); }} className="w-auto">
          <option value="">All batches</option>
          {data.tags.map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
          <option value={NO_BATCH}>(no batch)</option>
        </Select>
        <Select value={state} onChange={(e) => setState(e.target.value)} className="w-auto">
          <option value="">Any readiness</option>
          {(Object.keys(MAILBOX_STATE) as MailboxState[]).map((k) => (
            <option key={k} value={k}>{MAILBOX_STATE[k].label}</option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto">
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
        <Input placeholder="Search email…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56" />
        <span className="ml-auto text-xs text-[var(--text-muted)]">{num(rows.length)} mailbox(es)</span>
      </div>

      {canEdit && (chosen.length > 0 || op) && (
        <Card className="sticky top-2 z-10 border-[var(--accent)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{num(chosen.length)} selected</span>
            <Select value={target} onChange={(e) => setTarget(e.target.value)} className="w-auto">
              <option value="">Move to batch…</option>
              {data.tags.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </Select>
            <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <Toggle checked={exclusive} onChange={setExclusive} /> remove from other batches
            </label>
            <Button variant="primary" disabled={busy || running || !target || !chosen.length} onClick={() => move(false)}>
              Move
            </Button>
            <Button variant="danger" disabled={busy || running || !chosen.length} onClick={() => move(true)}>
              Remove from all batches
            </Button>
            <Button variant="ghost" onClick={() => setSelected({})}>Clear</Button>
          </div>
          {msg && <div className="mt-2 text-sm">{msg}</div>}
          <OpProgress op={op} setOp={setOp} onDone={onDone} />
        </Card>
      )}

      {rows.length === 0 ? (
        <EmptyState title="No mailboxes match" hint="Change the batch or filters." />
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                {canEdit && (
                  <Th>
                    <input
                      type="checkbox"
                      aria-label="Select all matching"
                      checked={allChosen}
                      onChange={(e) => setSelected(e.target.checked ? Object.fromEntries(rows.map(({ m }) => [m.email, true])) : {})}
                    />
                  </Th>
                )}
                <Th>Email</Th>
                <Th>Batch</Th>
                <Th>Readiness</Th>
                <Th>Status</Th>
                <Th>Type</Th>
                <Th>Warmup score</Th>
                <Th>Warmup age</Th>
                <Th>Daily limit</Th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map(({ m, st }) => (
                <tr key={m.email} className="hover:bg-[var(--surface-2)]">
                  {canEdit && (
                    <Td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${m.email}`}
                        checked={!!selected[m.email]}
                        onChange={(e) => setSelected((s) => ({ ...s, [m.email]: e.target.checked }))}
                      />
                    </Td>
                  )}
                  <Td className="font-medium">{m.email}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {m.tag_ids.length === 0 ? (
                        <span className="text-[var(--text-faint)]">—</span>
                      ) : (
                        m.tag_ids.map((t) => (
                          <Badge key={t} tone="info">{tagLabel.get(t) ?? "?"}</Badge>
                        ))
                      )}
                    </div>
                  </Td>
                  <Td>
                    <Badge tone={MAILBOX_STATE[st].tone}>{MAILBOX_STATE[st].label}</Badge>
                  </Td>
                  <Td className="text-[var(--text-muted)]">{STATUS_LABEL[String(m.status)] ?? "Unknown"}</Td>
                  <Td className="text-[var(--text-muted)]">{PROVIDER_LABEL[String(m.provider_code)] ?? "—"}</Td>
                  <Td className="tabular-nums">{m.warmup_score ?? "—"}</Td>
                  <Td className="tabular-nums text-[var(--text-muted)]">{warmupDays(m) != null ? `${warmupDays(m)}d` : "—"}</Td>
                  <Td className="tabular-nums">{m.daily_limit ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {rows.length > shown && (
            <div className="flex justify-center">
              <Button onClick={() => setShown((s) => s + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------- Rotation tab ----------------------------- */

interface RotationPreview {
  from: { label: string };
  to: { label: string };
  from_mailboxes: number;
  to_mailboxes: number;
  to_paused: number;
  to_errors: number;
  campaigns: { id: string; name: string; status_label: string; senders_before: number; senders_after: number; from_removed: number }[];
  warnings: string[];
}

function RotationTab({
  data,
  stats,
  initial,
  canEdit,
  workspaceId,
  onDone,
}: {
  data: BmOverview;
  stats: BatchStats[];
  initial: { from: string; to: string } | null;
  canEdit: boolean;
  workspaceId: string;
  onDone: () => void;
}) {
  const tagged = stats.filter((s) => s.tag);
  const byId = new Map(stats.map((s) => [s.id, s]));
  const [from, setFrom] = useState(initial?.from ?? "");
  const [to, setTo] = useState(initial?.to ?? "");
  const usesFrom = (id: string) => (byId.get(from)?.campaigns ?? []).some((c) => c.id === id);
  const [picked, setPicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries((byId.get(initial?.from ?? "")?.sendingCampaigns ?? []).map((c) => [c.id, true])),
  );
  const [resume, setResume] = useState(true);
  const [limit, setLimit] = useState("");
  const [preview, setPreview] = useState<RotationPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [op, setOp] = useState<Op | null>(null);

  const campaignIds = Object.keys(picked).filter((k) => picked[k]);
  const tagLabel = new Map(data.tags.map((t) => [t.id, t.label]));
  const openCampaigns = data.campaigns.filter((c) => c.status !== 3);

  const pickFrom = (id: string) => {
    setFrom(id);
    setPreview(null);
    setPicked(Object.fromEntries((byId.get(id)?.sendingCampaigns ?? []).map((c) => [c.id, true])));
  };

  const body = (dry: boolean) => ({
    from_tag_id: from,
    to_tag_id: to,
    campaign_ids: campaignIds,
    resume_paused: resume,
    daily_limit: limit === "" ? null : Number(limit),
    dry_run: dry,
  });

  const doPreview = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post<{ data: RotationPreview }>(`/instantly/workspaces/${workspaceId}/batches/rotate`, body(true));
      setPreview(r.data);
    } catch (e) {
      setMsg(errMsg(e, "Preview failed"));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!preview || !window.confirm(`Swap ${preview.from.label} → ${preview.to.label} in ${campaignIds.length} campaign(s) in Instantly now?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post<{ message: string; data: Op }>(`/instantly/workspaces/${workspaceId}/batches/rotate`, body(false));
      setMsg(r.message);
      setOp(r.data);
      setPreview(null);
    } catch (e) {
      setMsg(errMsg(e, "Rotation failed"));
    } finally {
      setBusy(false);
    }
  };

  const optionLabel = (s: BatchStats) => `${s.label} — ${BATCH_STATE[s.state].label} (${s.total})`;

  return (
    <div className="space-y-4">
      {canEdit && (
        <Card className="space-y-4 p-4">
          <div>
            <div className="text-sm font-semibold">Rotate a batch</div>
            <div className="text-xs text-[var(--text-muted)]">
              Takes the outgoing batch out of the chosen campaigns and adds the incoming batch by tag, so future changes to that tag flow into the campaign automatically. The outgoing batch keeps warming.
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Outgoing batch (rotate out)">
              <Select value={from} onChange={(e) => pickFrom(e.target.value)}>
                <option value="">Choose…</option>
                {tagged.map((s) => (
                  <option key={s.id} value={s.id}>{optionLabel(s)}</option>
                ))}
              </Select>
            </Field>
            <Field label="Incoming batch (rotate in)">
              <Select value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }}>
                <option value="">Choose…</option>
                {tagged.filter((s) => s.id !== from).map((s) => (
                  <option key={s.id} value={s.id}>{optionLabel(s)}</option>
                ))}
              </Select>
            </Field>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-medium text-[var(--text-muted)]">Campaigns to change</div>
            {openCampaigns.length === 0 ? (
              <p className="text-xs text-[var(--text-faint)]">No open campaigns in this workspace.</p>
            ) : (
              <div className="grid gap-1 md:grid-cols-2">
                {openCampaigns.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={!!picked[c.id]}
                      onChange={(e) => { setPicked((p) => ({ ...p, [c.id]: e.target.checked })); setPreview(null); }}
                    />
                    <span className="truncate">{c.name}</span>
                    <Badge tone={c.sending ? "accent" : "neutral"}>{c.status_label}</Badge>
                    {from && usesFrom(c.id) && <Badge tone="warn">uses outgoing</Badge>}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <label className="flex items-center gap-2 text-sm">
              <Toggle checked={resume} onChange={(v) => { setResume(v); setPreview(null); }} /> Resume paused mailboxes in the incoming batch
            </label>
            <Field label="Set incoming daily limit (optional)">
              <Input type="number" min={0} className="w-28" value={limit} onChange={(e) => { setLimit(e.target.value); setPreview(null); }} placeholder="unchanged" />
            </Field>
            <div className="ml-auto flex gap-2">
              <Button onClick={doPreview} disabled={busy || !from || !to || !campaignIds.length}>
                {busy && !preview ? "Checking…" : "Preview"}
              </Button>
              <Button variant="primary" onClick={run} disabled={busy || !preview || (!!op && OP_RUNNING.includes(op.status))}>
                Rotate in Instantly
              </Button>
            </div>
          </div>

          {msg && <div className="text-sm">{msg}</div>}
          {preview && (
            <div className="space-y-2 rounded-lg bg-[var(--surface-2)] p-3 text-sm">
              <div>
                <span className="font-medium">{preview.from.label}</span> ({preview.from_mailboxes} mailboxes) →{" "}
                <span className="font-medium">{preview.to.label}</span> ({preview.to_mailboxes} mailboxes
                {preview.to_paused ? `, ${preview.to_paused} paused` : ""}
                {preview.to_errors ? `, ${preview.to_errors} in error` : ""})
              </div>
              <Table>
                <thead>
                  <tr>
                    <Th>Campaign</Th>
                    <Th>Status</Th>
                    <Th>Senders before</Th>
                    <Th>Removed</Th>
                    <Th>Senders after</Th>
                  </tr>
                </thead>
                <tbody>
                  {preview.campaigns.map((c) => (
                    <tr key={c.id}>
                      <Td className="font-medium">{c.name}</Td>
                      <Td>{c.status_label}</Td>
                      <Td className="tabular-nums">{num(c.senders_before)}</Td>
                      <Td className="tabular-nums">{num(c.from_removed)}</Td>
                      <Td className="tabular-nums">{num(c.senders_after)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              {preview.warnings.map((w) => (
                <div key={w} className="text-xs text-[var(--warn)]">⚠ {w}</div>
              ))}
            </div>
          )}
          <OpProgress op={op} setOp={setOp} onDone={onDone} />
        </Card>
      )}

      <div>
        <div className="mb-2 text-sm font-semibold">Which batches each campaign sends from</div>
        {data.campaigns.length === 0 ? (
          <EmptyState title="No campaigns" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Campaign</Th>
                <Th>Status</Th>
                <Th>Batches (by tag)</Th>
                <Th>Individually listed mailboxes</Th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((c) => (
                <tr key={c.id}>
                  <Td className="font-medium">{c.name}</Td>
                  <Td>
                    <Badge tone={c.sending ? "accent" : "neutral"}>{c.status_label}</Badge>
                  </Td>
                  <Td>
                    {!c.senders_known ? (
                      <span className="text-xs text-[var(--text-faint)]">{c.status === 3 ? "completed" : "unknown"}</span>
                    ) : c.email_tag_list.length === 0 ? (
                      <span className="text-[var(--text-faint)]">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {c.email_tag_list.map((t) => (
                          <Badge key={t} tone="info">
                            {tagLabel.get(t) ?? "deleted tag"} · {byId.get(t)?.total ?? 0}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </Td>
                  <Td className="tabular-nums">{c.senders_known ? num(c.email_list.length) : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
    </div>
  );
}

/* --------------------------------- Tags tab -------------------------------- */

function TagsTab({
  data,
  stats,
  canEdit,
  workspaceId,
  onChanged,
  onOpen,
}: {
  data: BmOverview;
  stats: BatchStats[];
  canEdit: boolean;
  workspaceId: string;
  onChanged: () => void;
  onOpen: (id: string) => void;
}) {
  const [newLabel, setNewLabel] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [editing, setEditing] = useState<{ id: string; label: string; description: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const byId = new Map(stats.map((s) => [s.id, s]));
  const base = `/instantly/workspaces/${workspaceId}/tags`;

  const act = async (fn: () => Promise<{ message: string }>) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await fn();
      setNotice({ ok: true, text: r.message });
      onChanged();
      return true;
    } catch (e) {
      setNotice({ ok: false, text: errMsg(e, "Request failed") });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (await act(() => api.post<{ message: string }>(base, { label: newLabel.trim(), description: newDesc.trim() || null }))) {
      setNewLabel("");
      setNewDesc("");
    }
  };
  const save = async () => {
    if (!editing) return;
    if (await act(() => api.patch<{ message: string }>(`${base}/${editing.id}`, { label: editing.label.trim(), description: editing.description.trim() || null }))) {
      setEditing(null);
    }
  };
  const remove = async (id: string, label: string) => {
    const s = byId.get(id);
    const extra = [
      s?.total ? `${s.total} mailbox(es) will lose this tag` : null,
      s?.campaigns.length ? `${s.campaigns.length} campaign(s) select senders by this tag and will LOSE those senders` : null,
    ].filter(Boolean);
    if (!window.confirm(`Delete batch “${label}” in Instantly?${extra.length ? `\n\n• ${extra.join("\n• ")}` : ""}`)) return;
    await act(() => api.del<{ message: string }>(`${base}/${id}`));
  };

  return (
    <div className="space-y-4">
      {canEdit && (
        <Card className="flex flex-wrap items-end gap-3 p-4">
          <Field label="New batch (tag) name">
            <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Batch 7" className="w-48" />
          </Field>
          <Field label="Description (optional)">
            <Input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Zapmail Google, Dec order" className="w-72" />
          </Field>
          <Button variant="primary" onClick={create} disabled={busy || !newLabel.trim()}>
            <Icon name="plus" size={14} /> Create in Instantly
          </Button>
          <span className="text-xs text-[var(--text-faint)]">Then put mailboxes in it from the Mailboxes tab.</span>
        </Card>
      )}
      {notice && (notice.ok ? <Badge tone="ok">{notice.text}</Badge> : <ErrorNote message={notice.text} />)}

      {data.tags.length === 0 ? (
        <EmptyState title="No tags in this workspace" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Batch</Th>
              <Th>Description</Th>
              <Th>Mailboxes</Th>
              <Th>State</Th>
              <Th>Used by campaigns</Th>
              {canEdit && <Th>{""}</Th>}
            </tr>
          </thead>
          <tbody>
            {data.tags.map((t) => {
              const s = byId.get(t.id);
              const isEditing = editing?.id === t.id;
              return (
                <tr key={t.id}>
                  <Td className="font-medium">
                    {isEditing ? (
                      <Input value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} className="w-40" />
                    ) : (
                      <button className="hover:underline" onClick={() => onOpen(t.id)}>{t.label}</button>
                    )}
                  </Td>
                  <Td className="text-[var(--text-muted)]">
                    {isEditing ? (
                      <Input value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} className="w-64" />
                    ) : (
                      t.description || "—"
                    )}
                  </Td>
                  <Td className="tabular-nums">{num(s?.total ?? 0)}</Td>
                  <Td>{s && <Badge tone={BATCH_STATE[s.state].tone}>{BATCH_STATE[s.state].label}</Badge>}</Td>
                  <Td className="text-[var(--text-muted)]">{s?.campaigns.map((c) => c.name).join(", ") || "—"}</Td>
                  {canEdit && (
                    <Td>
                      <div className="flex justify-end gap-1">
                        {isEditing ? (
                          <>
                            <Button size="sm" variant="primary" onClick={save} disabled={busy || !editing.label.trim()}>Save</Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                          </>
                        ) : (
                          <>
                            <Button size="sm" onClick={() => setEditing({ id: t.id, label: t.label, description: t.description ?? "" })}>Rename</Button>
                            <Button size="sm" variant="danger" onClick={() => remove(t.id, t.label)} disabled={busy}>Delete</Button>
                          </>
                        )}
                      </div>
                    </Td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </div>
  );
}

/* ------------------------------ Op progress ------------------------------- */

function OpProgress({ op, setOp, onDone }: { op: Op | null; setOp: (o: Op) => void; onDone: () => void }) {
  useEffect(() => {
    if (!op || !OP_RUNNING.includes(op.status)) return;
    const t = setInterval(async () => {
      try {
        const r = await api.get<{ data: Op }>(`/mailbox-operations/${op.id}`);
        setOp(r.data);
        if (!OP_RUNNING.includes(r.data.status)) onDone();
      } catch {
        /* keep polling */
      }
    }, 2500);
    return () => clearInterval(t);
  }, [op, setOp, onDone]);

  if (!op) return null;
  const tone = op.status === "completed" ? "ok" : op.status === "failed" ? "bad" : op.status === "completed_with_errors" ? "warn" : "info";
  return (
    <div className="mt-3">
      <div className="flex items-center gap-2 text-sm">
        <Badge tone={tone}>{labelize(op.status)}</Badge>
        <span className="tabular-nums">
          {num(op.done)} / {num(op.total)} steps{op.failed ? ` · ${num(op.failed)} failed` : ""}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-[var(--surface-2)]">
        <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${op.total ? Math.min(100, Math.round(((op.done + op.failed) / op.total) * 100)) : 0}%` }} />
      </div>
      {(op.log?.length ?? 0) > 0 && (
        <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap text-xs text-[var(--text-muted)]">{op.log!.join("\n")}</pre>
      )}
    </div>
  );
}
