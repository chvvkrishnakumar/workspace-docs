import { useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, FolderOpen, Plus, Upload, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOrg } from "@/lib/org-context";
import { getStoredUser } from "@/lib/auth-storage";
import { documentError, documentKeys, documentsApi, type DocumentDetails } from "@/services/documents";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function DocumentLibrary() {
  const { activeOrgId, isLoading, refetch } = useOrg();
  const userId = getStoredUser()?.id;
  const scope = `${userId}:${activeOrgId}`;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [access, setAccess] = useState<"owner" | "shared">("owner");
  const [error, setError] = useState("");

  const list = useQuery({
    queryKey: documentKeys.list(scope),
    queryFn: ({ signal }) => documentsApi.list(signal),
    enabled: !!activeOrgId,
  });

  const openNewDocument = (document: DocumentDetails) => {
    queryClient.setQueryData(documentKeys.detail(scope, document.id), document);
    void queryClient.invalidateQueries({ queryKey: documentKeys.list(scope) });
    void navigate({ to: "/documents/$id", params: { id: document.id } });
  };

  const create = useMutation({
    mutationFn: documentsApi.create,
    onSuccess: openNewDocument,
    onError: (error) => setError(documentError(error, "Could not create the document. Try again.")),
  });
  const upload = useMutation({
    mutationFn: documentsApi.importText,
    onSuccess: openNewDocument,
    onError: (error) => setError(documentError(error, "Could not import the file. Try again.")),
  });

  const busy = create.isPending || upload.isPending || !activeOrgId;
  const items = list.data?.filter((document) => document.access === access) ?? [];

  return (
    <section className="mx-auto max-w-5xl space-y-7 py-2 sm:py-6">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Documents</h1>
          <p className="mt-2 text-muted-foreground">Create, edit, and share documents in your workspace.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => input.current?.click()} aria-describedby="import-info">
            <Upload /> {upload.isPending ? "Importing…" : "Import .txt"}
          </Button>
          <Button disabled={busy} onClick={() => { setError(""); create.mutate(); }}>
            <Plus /> {create.isPending ? "Creating…" : "New document"}
          </Button>
        </div>
      </header>

      <input
        ref={input}
        type="file"
        accept=".txt,text/plain"
        aria-label="Import a UTF-8 text file"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          if (!/\.txt$/i.test(file.name) || file.size > 128 * 1024) {
            setError("Choose a UTF-8 .txt file that is 128 KB or smaller.");
            return;
          }
          setError("");
          upload.mutate(file);
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div role="group" aria-label="Filter documents" className="flex gap-1">
          <Button variant={access === "owner" ? "secondary" : "ghost"} aria-pressed={access === "owner"} onClick={() => setAccess("owner")}>
            <FolderOpen /> Owned
          </Button>
          <Button variant={access === "shared" ? "secondary" : "ghost"} aria-pressed={access === "shared"} onClick={() => setAccess("shared")}>
            <Users /> Shared with me
          </Button>
        </div>
        <span id="import-info" className="text-sm text-muted-foreground">UTF-8 .txt files up to 128 KB</span>
      </div>

      {error && <p role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}

      {!activeOrgId && !isLoading ? (
        <div className="rounded-xl border p-8 text-center">
          <p role="alert">Could not load the active workspace.</p>
          <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : list.isPending ? (
        <p role="status" className="py-10 text-center text-muted-foreground">Loading documents…</p>
      ) : list.isError ? (
        <div className="rounded-xl border p-8 text-center">
          <p role="alert">{documentError(list.error, "Could not load your documents.")}</p>
          <Button variant="outline" className="mt-4" onClick={() => void list.refetch()}>Try again</Button>
        </div>
      ) : items.length === 0 ? (
        <div className="grid min-h-56 place-content-center justify-items-center gap-2 rounded-xl border border-dashed p-8 text-center">
          <FileText aria-hidden className="mb-2 size-7 text-primary" />
          <h2 className="font-semibold">{access === "owner" ? "No documents yet" : "No shared documents yet"}</h2>
          <p className="text-sm text-muted-foreground">
            {access === "owner" ? "Create a blank document or import a text file." : "Documents shared with your account appear here, including from other workspaces."}
          </p>
        </div>
      ) : (
        <ul aria-label={access === "owner" ? "Owned documents" : "Shared documents"} className="divide-y overflow-hidden rounded-xl border bg-card">
          {items.map((document) => (
            <li key={document.id}>
              <Link
                to="/documents/$id"
                params={{ id: document.id }}
                className="flex items-center gap-4 px-4 py-4 outline-offset-[-3px] hover:bg-muted/60 sm:px-5"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <FileText className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{document.title}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {document.access === "owner" ? "Owned by you" : `Shared by ${document.ownerName}`}
                  </span>
                </span>
                <time dateTime={document.updatedAt} className="hidden text-sm text-muted-foreground sm:block">
                  {dateFormat.format(new Date(document.updatedAt))}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
