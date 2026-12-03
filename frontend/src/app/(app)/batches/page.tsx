"use client";

import { useEffect, useState } from "react";
import { BatchManager } from "@/components/batch-manager";
import { EmptyState, ErrorNote, PageHeader, Select, Spinner } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { InstantlyWorkspaceRef } from "@/lib/types";

export default function BatchesPage() {
  const { isViewer } = useAuth();
  const [workspaces, setWorkspaces] = useState<InstantlyWorkspaceRef[]>([]);
  const [ws, setWs] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const r = await api.get<{ data: InstantlyWorkspaceRef[] }>("/instantly/workspaces");
        if (cancelled) return;
        setWorkspaces(r.data);
        if (r.data.length) setWs((cur) => cur || r.data[0].workspace_id);
      } catch (e) {
        if (!cancelled) setError(e instanceof ApiError ? e.message : "Failed to load workspaces");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div>
      <PageHeader
        title="Batches"
        subtitle="Which batch to use next, mailboxes by batch, campaign rotation and tag management — live from each workspace's Instantly API."
        actions={
          <Select className="w-72" value={ws} onChange={(e) => setWs(e.target.value)}>
            {loading && <option value="">Loading workspaces…</option>}
            {workspaces.map((w) => (
              <option key={w.workspace_id} value={w.workspace_id}>
                {w.name} ({w.code})
              </option>
            ))}
          </Select>
        }
      />
      {error && <ErrorNote message={error} />}
      {loading ? (
        <Spinner />
      ) : !ws ? (
        <EmptyState title="No connected workspaces" hint="Connect an Instantly workspace under Integrations first." />
      ) : (
        <BatchManager key={ws} workspaceId={ws} canEdit={!isViewer} />
      )}
    </div>
  );
}
