import { useCallback, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Button } from "@/components/ui/button";
import { getStoredUser } from "@/lib/auth-storage";
import { useOrg } from "@/lib/org-context";
import { DocumentEditor } from "@/modules/documents/DocumentEditor";
import { documentError, documentKeys, documentsApi, type DocumentDetails } from "@/services/documents";

export const Route = createFileRoute("/_MainLayout/documents/$id")({ component: DocumentPage });

function DocumentPage() {
  const { id } = Route.useParams();
  const { activeOrgId, isLoading, refetch } = useOrg();
  const scope = `${getStoredUser()?.id}:${activeOrgId}`;
  const queryClient = useQueryClient();
  const [reloadCount, setReloadCount] = useState(0);
  const [reloadError, setReloadError] = useState("");
  const query = useQuery({
    queryKey: documentKeys.detail(scope, id),
    queryFn: ({ signal }) => documentsApi.get(id, signal),
    enabled: !!activeOrgId,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: (count, error) => !(isAxiosError(error) && (error.response?.status ?? 500) < 500) && count < 1,
  });

  const onSaved = useCallback((updated: DocumentDetails) => {
    queryClient.setQueryData(documentKeys.detail(scope, id), updated);
    void queryClient.invalidateQueries({ queryKey: documentKeys.list(scope), refetchType: "none" });
  }, [id, queryClient, scope]);

  if (!activeOrgId && !isLoading) {
    return (
      <section className="mx-auto max-w-xl space-y-4 rounded-xl border p-6">
        <p role="alert">Could not load the active workspace.</p>
        <Button onClick={() => void refetch()}>Try again</Button>
      </section>
    );
  }
  if (query.isPending) return <p role="status">Loading document…</p>;
  if (!query.data) {
    return (
      <section className="mx-auto max-w-xl space-y-4 rounded-xl border p-6">
        <h1 className="text-xl font-semibold">Could not open document</h1>
        <p role="alert" className="text-muted-foreground">{documentError(query.error, "Try again or return to your documents.")}</p>
        <div className="flex gap-2">
          <Button variant="outline" asChild><Link to="/">All documents</Link></Button>
          <Button onClick={() => void query.refetch()}>Try again</Button>
        </div>
      </section>
    );
  }

  return (
    <>
      {reloadError && <p role="alert" className="mx-auto mb-4 max-w-5xl text-sm text-destructive">{reloadError}</p>}
      <DocumentEditor
        key={`${scope}:${id}:${reloadCount}`}
        document={query.data}
        onSaved={onSaved}
        onReload={() => {
          setReloadError("");
          void query.refetch().then((result) => {
            if (result.isSuccess) setReloadCount((count) => count + 1);
            else setReloadError(documentError(result.error, "Could not load the latest version. Your edits are still here."));
          });
        }}
        reloading={query.isFetching}
      />
    </>
  );
}
