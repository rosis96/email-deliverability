"use client";

import { useState } from "react";
import { Badge, Button, Card, Drawer, Field, Input, Select } from "./ui";
import { Icon } from "./icons";
import { api, ApiError } from "@/lib/api";
import { num } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";
import type { WorkspaceSummary } from "@/lib/types";

type Form = { name: string; code: string; status: string; notes: string };
const EMPTY: Form = { name: "", code: "", status: "active", notes: "" };

const STATUS_TONE: Record<string, "ok" | "warn" | "neutral"> = { active: "ok", expired: "warn", unverified: "neutral" };

/**
 * Add, edit and delete workspaces (managers and admins). Deleting is a soft
 * delete here: the workspace disappears from the app and its stored Instantly
 * API key is removed. Nothing is deleted inside Instantly.
 */
export function WorkspaceManager({
  workspaces,
  canManage,
  onChanged,
}: {
  workspaces: WorkspaceSummary[];
  canManage: boolean;
  onChanged: (message: string) => void;
}) {
  const { reload: reloadSwitcher } = useWorkspace();
  const [editing, setEditing] = useState<WorkspaceSummary | "new" | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [deleting, setDeleting] = useState<WorkspaceSummary | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const openNew = () => {
    setForm(EMPTY);
    setErr(null);
    setEditing("new");
  };
  const openEdit = (w: WorkspaceSummary) => {
    setForm({ name: w.name, code: w.code, status: w.status, notes: w.notes ?? "" });
    setErr(null);
    setEditing(w);
  };

  const done = (message: string) => {
    reloadSwitcher();
    onChanged(message);
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { name: form.name.trim(), code: form.code.trim(), status: form.status, notes: form.notes.trim() || null };
      const r =
        editing === "new"
          ? await api.post<{ message: string }>("/workspaces", body)
          : await api.patch<{ message: string }>(`/workspaces/${(editing as WorkspaceSummary).id}`, body);
      setEditing(null);
      done(r.message);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not save the workspace.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.del<{ message: string }>(`/workspaces/${deleting.id}`);
      setDeleting(null);
      done(r.message);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not delete the workspace.");
    } finally {
      setBusy(false);
    }
  };

  const sorted = [...workspaces].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Card className="mb-6 overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">Workspaces</h2>
          <p className="text-xs text-[var(--text-muted)]">One per client. Connect each to its Instantly API key below.</p>
        </div>
        {canManage && (
          <Button size="sm" variant="primary" onClick={openNew}>
            <Icon name="plus" size={14} /> New workspace
          </Button>
        )}
      </div>

      <div className="divide-y divide-[var(--border)]">
        {sorted.length === 0 && <div className="px-5 py-6 text-sm text-[var(--text-muted)]">No workspaces yet.</div>}
        {sorted.map((w) =>
          deleting?.id === w.id ? (
            <div key={w.id} className="bg-[var(--bad-bg)] px-5 py-4">
              <div className="text-sm font-semibold text-[var(--bad)]">Delete {w.name}?</div>
              <ul className="mt-1 list-disc pl-5 text-xs text-[var(--text-muted)]">
                <li>It disappears from every page, the workspace switcher and the overview.</li>
                {w.has_instantly_key && <li>Its stored Instantly API key is removed, so syncing stops.</li>}
                <li>Nothing is deleted in Instantly. Its history stays in the database for the audit log.</li>
              </ul>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Field label={`Type ${w.code} to confirm`}>
                  <Input className="w-40" value={confirmText} autoFocus onChange={(e) => setConfirmText(e.target.value)} />
                </Field>
                <Button variant="danger" onClick={remove} disabled={busy || confirmText.trim().toUpperCase() !== w.code.toUpperCase()}>
                  {busy ? "Deleting…" : "Delete workspace"}
                </Button>
                <Button variant="ghost" onClick={() => setDeleting(null)} disabled={busy}>
                  Cancel
                </Button>
              </div>
              {err && <p className="mt-2 text-xs text-[var(--bad)]">{err}</p>}
            </div>
          ) : (
            <div key={w.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 transition-colors hover:bg-[var(--surface-2)]">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{w.name}</span>
                  <span className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">{w.code}</span>
                  <Badge tone={STATUS_TONE[w.status] ?? "neutral"}>{w.status}</Badge>
                  {w.has_instantly_key ? (
                    <span className="text-[11px] text-[var(--ok)]">Instantly connected</span>
                  ) : (
                    <span className="text-[11px] text-[var(--text-faint)]">No API key</span>
                  )}
                </div>
                {w.notes && <div className="truncate text-xs text-[var(--text-faint)]">{w.notes}</div>}
              </div>
              <span className="text-xs text-[var(--text-faint)]">{num(w.batches_count)} batches</span>
              {canManage && (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEdit(w)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-[var(--bad)]"
                    onClick={() => {
                      setConfirmText("");
                      setErr(null);
                      setDeleting(w);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </div>
          ),
        )}
      </div>

      <Drawer
        open={editing != null}
        onClose={() => !busy && setEditing(null)}
        title={editing === "new" ? "New workspace" : `Edit ${(editing as WorkspaceSummary | null)?.name ?? ""}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} disabled={busy || !form.name.trim() || !form.code.trim()}>
              {busy ? "Saving…" : editing === "new" ? "Create workspace" : "Save changes"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label="Name">
            <Input value={form.name} maxLength={120} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Code" hint="Short unique tag, e.g. NE or ACME. Letters, numbers, - and _.">
            <Input value={form.code} maxLength={20} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Status" hint="Expired and unverified workspaces are left out of totals (shown as unknown, never zero).">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="unverified">Unverified</option>
            </Select>
          </Field>
          <Field label="Notes">
            <textarea
              value={form.notes}
              maxLength={2000}
              rows={3}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </Field>
          {err && <p className="text-xs text-[var(--bad)]">{err}</p>}
        </div>
      </Drawer>
    </Card>
  );
}
