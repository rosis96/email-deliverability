"use client";

import { BatchManager } from "@/components/batch-manager";
import { EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useWorkspace } from "@/lib/workspace";

export default function BatchesPage() {
  const { isViewer } = useAuth();
  const { workspaceId: ws, loading, error } = useWorkspace();

  return (
    <div>
      <PageHeader
        title="Batches"
        subtitle="Which batch to use next, mailboxes by batch, campaign rotation and tag management, live from each workspace's Instantly API."
      />
      {error && (
        <div className="mb-4">
          <ErrorNote message={error} />
        </div>
      )}
      {loading ? (
        <Spinner />
      ) : !ws ? (
        <EmptyState
          icon="integrations"
          title="No connected workspaces"
          hint="Connect an Instantly workspace under Integrations first."
        />
      ) : (
        <BatchManager key={ws} workspaceId={ws} canEdit={!isViewer} />
      )}
    </div>
  );
}
