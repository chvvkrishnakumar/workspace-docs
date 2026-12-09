import { useCallback, useState, type FormEvent } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Link } from "@tanstack/react-router";
import { Bold, Check, ChevronLeft, Heading1, Heading2, Italic, List, ListOrdered, Redo2, Undo2, Underline, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { documentError, documentsApi, type DocumentDetails } from "@/services/documents";
import { useDocumentDraft } from "./useDocumentDraft";
import "./document-editor.css";

const extensions = [StarterKit.configure({
  blockquote: false,
  code: false,
  codeBlock: false,
  horizontalRule: false,
  link: false,
  strike: false,
  heading: { levels: [1, 2, 3] },
})];

const editorOptions = {
  extensions,
  editorProps: {
    attributes: {
      class: "document-content",
      role: "textbox",
      "aria-label": "Document content",
      "aria-multiline": "true",
      spellcheck: "true",
    },
  },
};

type ToolbarAction = {
  label: string;
  Icon: LucideIcon;
  pressed?: boolean;
  disabled?: boolean;
  run: () => void;
};

function EditorToolbar({ editor }: { editor: Editor }) {
  const formats = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      heading1: editor.isActive("heading", { level: 1 }),
      heading2: editor.isActive("heading", { level: 2 }),
      bulletList: editor.isActive("bulletList"),
      orderedList: editor.isActive("orderedList"),
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });

  const groups: ToolbarAction[][] = [
    [
      { label: "Bold", Icon: Bold, pressed: formats.bold, run: () => editor.chain().focus().toggleBold().run() },
      { label: "Italic", Icon: Italic, pressed: formats.italic, run: () => editor.chain().focus().toggleItalic().run() },
      { label: "Underline", Icon: Underline, pressed: formats.underline, run: () => editor.chain().focus().toggleUnderline().run() },
    ],
    [
      { label: "Heading 1", Icon: Heading1, pressed: formats.heading1, run: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
      { label: "Heading 2", Icon: Heading2, pressed: formats.heading2, run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    ],
    [
      { label: "Bulleted list", Icon: List, pressed: formats.bulletList, run: () => editor.chain().focus().toggleBulletList().run() },
      { label: "Numbered list", Icon: ListOrdered, pressed: formats.orderedList, run: () => editor.chain().focus().toggleOrderedList().run() },
    ],
    [
      { label: "Undo", Icon: Undo2, disabled: !formats.canUndo, run: () => editor.chain().focus().undo().run() },
      { label: "Redo", Icon: Redo2, disabled: !formats.canRedo, run: () => editor.chain().focus().redo().run() },
    ],
  ];

  return (
    <div role="group" aria-label="Text formatting" className="flex flex-wrap gap-1 border-b bg-muted/50 px-2 py-2 sm:px-4">
      {groups.map((group) => (
        <div className="flex gap-1 border-r px-1 last:border-0" key={group[0].label}>
          {group.map(({ label, Icon, pressed, disabled, run }) => (
            <Button
              key={label}
              type="button"
              variant={pressed ? "secondary" : "ghost"}
              size="icon"
              className={`size-9 ${pressed ? "bg-primary/15 text-primary" : ""}`}
              aria-label={label}
              title={label}
              aria-pressed={pressed}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={run}
            >
              <Icon aria-hidden />
            </Button>
          ))}
        </div>
      ))}
    </div>
  );
}

function ShareDocument({
  document,
  prepare,
  onShared,
}: {
  document: DocumentDetails;
  prepare: () => Promise<string | null>;
  onShared: (updated: DocumentDetails) => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);

  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const revision = await prepare();
      if (!revision) {
        setError("Save the document before sharing it.");
        return;
      }
      const updated = await documentsApi.share(document.id, email, revision);
      onShared(updated);
      setEmail("");
      setNotice("Edit access granted.");
    } catch (cause) {
      setError(documentError(cause, "Could not share the document. Try again."));
    } finally {
      setWorking(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!working) setOpen(next); }}>
      <DialogTrigger asChild><Button><Users /> Share</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Share document</DialogTitle>
          <DialogDescription>Give a registered user permission to open and edit this document, even if they belong to another workspace.</DialogDescription>
        </DialogHeader>
        <form onSubmit={share} className="space-y-3">
          <Label htmlFor="share-email">Recipient email</Label>
          <div className="flex flex-wrap gap-2 sm:flex-nowrap">
            <Input
              id="share-email"
              type="email"
              autoComplete="off"
              maxLength={254}
              placeholder="name@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={working}
              required
            />
            <Button type="submit" disabled={working || !email.trim()}>{working ? "Sharing…" : "Grant access"}</Button>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        </form>
        <div className="space-y-3 border-t pt-4">
          <h3 className="text-sm font-medium">People with access</h3>
          <ul className="max-h-48 space-y-2 overflow-auto text-sm">
            <li className="flex justify-between gap-3">
              <span className="truncate">{document.ownerName} (you)</span><span className="text-muted-foreground">Owner</span>
            </li>
            {document.sharedWith.map((recipient) => (
              <li className="flex items-start justify-between gap-3" key={recipient.id}>
                <span className="min-w-0">
                  <span className="block truncate">{recipient.name}</span>
                  <span className="block truncate text-muted-foreground">{recipient.email}</span>
                </span>
                <span className="text-muted-foreground">Can edit</span>
              </li>
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const saveLabels = {
  saved: "All changes saved",
  pending: "Unsaved changes",
  saving: "Saving…",
  error: "Save failed",
  conflict: "Newer version available",
};

export function DocumentEditor({
  document,
  onSaved,
  onReload,
  reloading,
}: {
  document: DocumentDetails;
  onSaved: (updated: DocumentDetails) => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const draft = useDocumentDraft(document, onSaved);
  const { edit } = draft;
  const onUpdate = useCallback(({ editor }: { editor: Editor }) => edit({ content: editor.getJSON() }), [edit]);
  const editor = useEditor({ ...editorOptions, content: document.content, onUpdate });

  return (
    <section
      className="mx-auto max-w-5xl space-y-5 pb-8"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void draft.save();
        }
      }}
    >
      <Button variant="ghost" size="sm" className="-ml-2" asChild>
        <Link to="/"><ChevronLeft /> All documents</Link>
      </Button>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-52 flex-1">
          <label htmlFor="document-title" className="sr-only">Document title</label>
          <input
            id="document-title"
            className="w-full rounded-sm border-b border-transparent bg-transparent px-0 py-1 text-2xl font-semibold tracking-tight outline-none hover:border-border focus:border-primary sm:text-3xl"
            maxLength={120}
            value={draft.title}
            onChange={(event) => draft.edit({ title: event.target.value })}
            onBlur={() => {
              const title = draft.title.trim() || "Untitled document";
              if (title !== draft.title) draft.edit({ title });
            }}
          />
          <p className="mt-1 flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>{document.access === "owner" ? "Owned by you" : `Shared by ${document.ownerName}`}</span>
            <span role="status" className="inline-flex items-center gap-1">
              {draft.status === "saved" && <Check aria-hidden className="size-3.5" />} {saveLabels[draft.status]}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={draft.status === "saved" || draft.status === "saving" || draft.status === "conflict"}
            onClick={() => void draft.save()}
          >
            {draft.status === "error" ? "Retry save" : "Save"}
          </Button>
          {document.access === "owner" && (
            <ShareDocument
              document={document}
              prepare={async () => await draft.save() ? draft.getRevision() : null}
              onShared={draft.acceptSharedRevision}
            />
          )}
        </div>
      </header>

      {draft.error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 p-3">
          <p role="alert" className="text-sm text-destructive">{draft.error}</p>
          {draft.status === "conflict" && (
            <Button
              variant="outline"
              size="sm"
              disabled={reloading}
              onClick={() => {
                if (window.confirm("Discard your unsaved edits and load the latest version?")) onReload();
              }}
            >
              Load latest version
            </Button>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        {editor && <EditorToolbar editor={editor} />}
        <EditorContent editor={editor} />
      </div>

      <Dialog open={draft.blocker.status === "blocked"} onOpenChange={(open) => {
        if (!open && draft.blocker.status === "blocked") draft.blocker.reset();
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave with unsaved changes?</DialogTitle>
            <DialogDescription>Your latest edits are still in this tab.</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => draft.blocker.reset?.()}>Keep editing</Button>
            <Button variant="destructive" onClick={() => draft.blocker.proceed?.()}>Discard and leave</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
