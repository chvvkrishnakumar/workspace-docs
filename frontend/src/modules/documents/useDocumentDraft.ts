import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { documentError, documentsApi, isDocumentConflict, type DocumentDetails, type DocumentDraft } from "@/services/documents";

type SaveState = "saved" | "pending" | "saving" | "error" | "conflict";

export function useDocumentDraft(initial: DocumentDetails, onSaved: (document: DocumentDetails) => void) {
  const [title, setTitle] = useState(initial.title);
  const [status, setStatus] = useState<SaveState>("saved");
  const [error, setError] = useState("");
  const state = useRef({
    draft: { title: initial.title, content: initial.content },
    revision: initial.revision,
    version: 0,
    savedVersion: 0,
    conflict: false,
  });
  const timer = useRef<number>();
  const saving = useRef<Promise<boolean> | null>(null);

  const hasChanges = useCallback(() => state.current.version !== state.current.savedVersion, []);

  const save = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (saving.current) return saving.current;
    if (!hasChanges()) return Promise.resolve(true);
    if (state.current.conflict) return Promise.resolve(false);

    async function drain() {
      setStatus("saving");
      setError("");
      try {
        while (hasChanges()) {
          const { draft, revision, version } = state.current;
          const updated = await documentsApi.update(initial.id, {
            ...draft,
            title: draft.title.trim() || "Untitled document",
            revision,
          });
          state.current.revision = updated.revision;
          state.current.savedVersion = version;
          onSaved(updated);
        }
        setStatus("saved");
        return true;
      } catch (cause) {
        const conflict = isDocumentConflict(cause);
        state.current.conflict = conflict;
        setStatus(conflict ? "conflict" : "error");
        setError(documentError(cause, "Could not save the document. Try again."));
        return false;
      } finally {
        saving.current = null;
      }
    }

    saving.current = drain();
    return saving.current;
  }, [hasChanges, initial.id, onSaved]);

  const edit = useCallback((patch: Partial<DocumentDraft>) => {
    state.current.draft = { ...state.current.draft, ...patch };
    state.current.version++;
    if (patch.title !== undefined) setTitle(patch.title);
    if (state.current.conflict) return;

    if (!saving.current) setStatus("pending");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 700);
  }, [save]);

  const blocker = useBlocker({
    shouldBlockFn: async () => hasChanges() && !(await save()),
    enableBeforeUnload: hasChanges,
    withResolver: true,
  });

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return {
    title,
    status,
    error,
    edit,
    save,
    blocker,
    getRevision: () => state.current.revision,
    acceptSharedRevision: (document: DocumentDetails) => {
      state.current.revision = document.revision;
      onSaved(document);
    },
  };
}
