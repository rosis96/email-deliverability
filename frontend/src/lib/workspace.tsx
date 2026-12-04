"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, ApiError } from "./api";
import type { InstantlyWorkspaceRef } from "./types";

/**
 * The connected Instantly workspaces, loaded once for the whole app, plus the
 * one the operator is looking at. The choice is remembered across pages and
 * reloads so switching from Dashboard to Batches keeps the same workspace.
 */
interface WorkspaceState {
  workspaces: InstantlyWorkspaceRef[];
  current: InstantlyWorkspaceRef | null;
  workspaceId: string;
  setWorkspaceId: (id: string) => void;
  loading: boolean;
  error: string | null;
  /** Re-fetch the list, e.g. after a workspace is added, renamed or deleted. */
  reload: () => void;
}

const KEY = "revcadence_workspace";
const WorkspaceContext = createContext<WorkspaceState | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [workspaces, setWorkspaces] = useState<InstantlyWorkspaceRef[]>([]);
  const [workspaceId, setId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ data: InstantlyWorkspaceRef[] }>("/instantly/workspaces")
      .then((r) => {
        if (cancelled) return;
        setWorkspaces(r.data);
        let saved = "";
        try {
          saved = localStorage.getItem(KEY) ?? "";
        } catch {
          /* ignore */
        }
        // Keep the current pick if it still exists (e.g. after a rename).
        const pick = r.data.find((w) => w.workspace_id === saved) ?? r.data[0];
        setId(pick?.workspace_id ?? "");
      })
      .catch((e) => !cancelled && setError(e instanceof ApiError ? e.message : "Failed to load workspaces"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [version]);

  const setWorkspaceId = useCallback((id: string) => {
    setId(id);
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  const current = workspaces.find((w) => w.workspace_id === workspaceId) ?? null;

  return (
    <WorkspaceContext.Provider value={{ workspaces, current, workspaceId, setWorkspaceId, loading, error, reload }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceState {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used within WorkspaceProvider");
  return ctx;
}
