import { randomUUID } from "node:crypto";
import { ApiError } from "../../errors/api-error";
import {
  documentContentSchema,
  maxImportBytes,
  type DocumentContent,
  type Recipient,
  type StoredDocument,
  type UpdateDocument,
} from "./schemas";

export type DocumentActor = { id: string; name: string; orgId: string };

export interface DocumentStore {
  list(organizationId: string): Promise<StoredDocument[]>;
  listShared(userId: string): Promise<StoredDocument[]>;
  get(organizationId: string, id: string): Promise<StoredDocument | null>;
  getShared(userId: string, id: string): Promise<StoredDocument | null>;
  put(document: StoredDocument): Promise<void>;
  indexShare(userId: string, document: StoredDocument): Promise<void>;
  withWriteLock<T>(organizationId: string, id: string, write: () => Promise<T>): Promise<T>;
}

function ownsDocument(document: StoredDocument, actor: DocumentActor) {
  return document.organizationId === actor.orgId && document.ownerId === actor.id;
}

function hasGrant(document: StoredDocument, userId: string) {
  return document.sharedWith.some(({ id }) => id === userId);
}

function canAccess(document: StoredDocument, actor: DocumentActor) {
  return ownsDocument(document, actor) || hasGrant(document, actor.id);
}

function summary(document: StoredDocument, actor: DocumentActor) {
  const { id, title, ownerId, ownerName, updatedAt } = document;
  return { id, title, ownerId, ownerName, updatedAt, access: ownsDocument(document, actor) ? "owner" as const : "shared" as const };
}

function view(document: StoredDocument, actor: DocumentActor) {
  return {
    ...summary(document, actor),
    revision: document.revision,
    content: document.content,
    sharedWith: ownsDocument(document, actor) ? document.sharedWith : [],
  };
}

function touch(document: StoredDocument): StoredDocument {
  return { ...document, revision: randomUUID(), updatedAt: new Date().toISOString() };
}

export function createDocumentService(
  store: DocumentStore,
  findRecipient: (email: string) => Promise<Recipient | undefined>,
) {
  async function read(actor: DocumentActor, id: string) {
    const document = await store.get(actor.orgId, id) ?? await store.getShared(actor.id, id);
    if (!document || !canAccess(document, actor)) throw ApiError.notFound("Document");
    return document;
  }

  async function create(actor: DocumentActor, title = "Untitled document", content: DocumentContent = {
    type: "doc",
    content: [{ type: "paragraph" }],
  }) {
    const document: StoredDocument = {
      id: randomUUID(),
      organizationId: actor.orgId,
      ownerId: actor.id,
      ownerName: actor.name,
      title,
      content,
      revision: randomUUID(),
      updatedAt: new Date().toISOString(),
      sharedWith: [],
    };
    await store.put(document);
    return view(document, actor);
  }

  return {
    create,

    async list(actor: DocumentActor, page: number, limit: number) {
      const [local, shared] = await Promise.all([store.list(actor.orgId), store.listShared(actor.id)]);
      const byId = new Map<string, StoredDocument>();
      for (const document of local) {
        if (canAccess(document, actor)) byId.set(document.id, document);
      }
      for (const document of shared) {
        if (hasGrant(document, actor.id)) byId.set(document.id, document);
      }
      const visible = [...byId.values()]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
      const offset = (page - 1) * limit;
      const data = visible.slice(offset, offset + limit).map((document) => summary(document, actor));
      return {
        data,
        meta: {
          currentPage: page,
          itemsPerPage: limit,
          totalPages: Math.ceil(visible.length / limit),
          totalItems: visible.length,
          itemCount: data.length,
        },
      };
    },

    async get(actor: DocumentActor, id: string) {
      return view(await read(actor, id), actor);
    },

    async update(actor: DocumentActor, id: string, input: UpdateDocument) {
      const { organizationId } = await read(actor, id);
      return store.withWriteLock(organizationId, id, async () => {
        const current = await store.get(organizationId, id);
        if (!current || !canAccess(current, actor)) throw ApiError.notFound("Document");
        if (current.revision !== input.revision) {
          throw ApiError.conflict("This document changed. Reload the latest version before saving.");
        }
        const next = touch({
          ...current,
          title: input.title ?? current.title,
          content: input.content ?? current.content,
        });
        await store.put(next);
        return view(next, actor);
      });
    },

    async grantAccess(actor: DocumentActor, id: string, email: string, revision: string) {
      const original = await read(actor, id);
      if (!ownsDocument(original, actor)) throw new ApiError(403, "Only the owner can share this document");
      const recipient = await findRecipient(email);
      if (!recipient) throw new ApiError(404, "No account uses that email. Ask the recipient to sign up first.");
      if (recipient.id === actor.id) throw ApiError.badRequest("You already own this document");

      return store.withWriteLock(actor.orgId, id, async () => {
        const current = await read(actor, id);
        if (current.revision !== revision) throw ApiError.conflict("This document changed. Reload it before sharing.");
        const alreadyShared = hasGrant(current, recipient.id);
        if (!alreadyShared && current.sharedWith.length >= 100) {
          throw ApiError.badRequest("This document has reached its sharing limit");
        }

        // Write discovery first. The index alone never authorizes access, so a
        // failed document write leaves the recipient with no permissions.
        await store.indexShare(recipient.id, current);
        if (alreadyShared) return view(current, actor);
        const next = touch({ ...current, sharedWith: [...current.sharedWith, recipient] });
        await store.put(next);
        return view(next, actor);
      });
    },

    async importText(actor: DocumentActor, filename: string, bytes: Buffer) {
      if (!/\.txt$/i.test(filename)) throw new ApiError(415, "Upload a UTF-8 .txt file");
      if (bytes.length > maxImportBytes) throw new ApiError(413, "Text files must be 128 KB or smaller");

      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw ApiError.badRequest("The file must contain valid UTF-8 text");
      }
      if (text.includes("\0")) throw ApiError.badRequest("The file must contain plain text");

      const title = filename.replace(/\.txt$/i, "").trim().slice(0, 120).trim() || "Imported document";
      const content = documentContentSchema.safeParse({
        type: "doc",
        content: text.split(/\r\n|\r|\n/).map((line) => line
          ? { type: "paragraph", content: [{ type: "text", text: line }] }
          : { type: "paragraph" }),
      });
      if (!content.success) throw ApiError.badRequest("The file contains too many lines to import");
      return create(actor, title, content.data);
    },
  };
}
