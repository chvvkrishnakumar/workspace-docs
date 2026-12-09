import { describe, expect, test } from "bun:test";
import { documentContentSchema, type StoredDocument } from "../src/services/documents/schemas";
import { createDocumentService, type DocumentStore } from "../src/services/documents/service";

function fixtures() {
  const records = new Map<string, StoredDocument>();
  const shares = new Map<string, Map<string, string>>();
  let failNextWrite = false;
  const store: DocumentStore = {
    async list(orgId) {
      return [...records.values()].filter((document) => document.organizationId === orgId).map((item) => structuredClone(item));
    },
    async get(orgId, id) {
      return structuredClone(records.get(`${orgId}/${id}`) ?? null);
    },
    async listShared(userId) {
      const entries = shares.get(userId) ?? [];
      const documents: StoredDocument[] = [];
      for (const [id, orgId] of entries) {
        const document = await store.get(orgId, id);
        if (document) documents.push(document);
      }
      return documents;
    },
    async getShared(userId, id) {
      const orgId = shares.get(userId)?.get(id);
      return orgId ? store.get(orgId, id) : null;
    },
    async indexShare(userId, document) {
      const entries = shares.get(userId) ?? new Map<string, string>();
      entries.set(document.id, document.organizationId);
      shares.set(userId, entries);
    },
    async put(document) {
      if (failNextWrite) {
        failNextWrite = false;
        throw new Error("Storage write failed");
      }
      records.set(`${document.organizationId}/${document.id}`, structuredClone(document));
    },
    async withWriteLock(_orgId, _id, write) {
      return write();
    },
  };
  const owner = { id: "owner", name: "Owner", orgId: "workspace" };
  const recipient = { id: "recipient", name: "Recipient", orgId: "workspace", email: "recipient@example.test" };
  const external = { id: "external", name: "External", orgId: "other-workspace", email: "external@example.test" };
  const outsider = { id: "outsider", name: "Outsider", orgId: external.orgId };
  const service = createDocumentService(store, async (email) =>
    [recipient, external].find((account) => account.email === email.toLowerCase()));
  return { service, store, owner, recipient, outsider, external, failWrite: () => { failNextWrite = true; } };
}

describe("document workflow", () => {
  test("a grant reveals a private document to one workspace member only", async () => {
    const { service, owner, recipient, outsider } = fixtures();
    const document = await service.create(owner);
    expect((await service.list(owner, 1, 20)).data[0].access).toBe("owner");
    expect((await service.list(recipient, 1, 20)).data).toEqual([]);
    await expect(service.get(recipient, document.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.get(outsider, document.id)).rejects.toMatchObject({ statusCode: 404 });

    const granted = await service.grantAccess(owner, document.id, recipient.email, document.revision);
    const repeated = await service.grantAccess(owner, document.id, recipient.email, granted.revision);
    expect(repeated.revision).toBe(granted.revision);
    expect((await service.list(recipient, 1, 20)).data[0].access).toBe("shared");
    expect((await service.list(recipient, 1, 20)).meta.totalItems).toBe(1);
    expect((await service.get(recipient, document.id)).sharedWith).toEqual([]);
    await expect(service.grantAccess(recipient, document.id, recipient.email, granted.revision))
      .rejects.toMatchObject({ statusCode: 403 });
    await expect(service.update(outsider, document.id, { title: "Invalid", revision: granted.revision }))
      .rejects.toMatchObject({ statusCode: 404 });
  });

  test("an external recipient can find and edit the document, while their workspace peers cannot", async () => {
    const { service, owner, external, outsider } = fixtures();
    const document = await service.create(owner);
    await expect(service.grantAccess(owner, document.id, "missing@example.test", document.revision))
      .rejects.toMatchObject({ statusCode: 404 });
    const shared = await service.grantAccess(owner, document.id, external.email, document.revision);
    expect((await service.list(external, 1, 20)).data).toMatchObject([{ id: document.id, access: "shared" }]);
    expect((await service.list(outsider, 1, 20)).data).toEqual([]);
    await expect(service.get(outsider, document.id)).rejects.toMatchObject({ statusCode: 404 });
    await service.update(external, document.id, { title: "External edit", revision: shared.revision });
    expect(await service.get(owner, document.id)).toMatchObject({ title: "External edit", ownerId: owner.id });
  });

  test("a share index without a matching document grant does not authorize access", async () => {
    const { service, failWrite, owner, external } = fixtures();
    const document = await service.create(owner);
    failWrite();
    await expect(service.grantAccess(owner, document.id, external.email, document.revision))
      .rejects.toThrow("Storage write failed");
    await expect(service.get(external, document.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await service.list(external, 1, 20)).data).toEqual([]);
    await service.grantAccess(owner, document.id, external.email, document.revision);
    expect((await service.get(external, document.id)).access).toBe("shared");
  });

  test("documents shared before recipient indexing still open in their workspace", async () => {
    const { service, store, owner, recipient } = fixtures();
    const { id } = await service.create(owner);
    const stored = (await store.get(owner.orgId, id))!;
    await store.put({ ...stored, sharedWith: [recipient] });
    expect((await service.get(recipient, id)).access).toBe("shared");
    expect((await service.list(recipient, 1, 20)).meta.totalItems).toBe(1);
  });

  test("recipient edits preserve the owner, formatting, access grant, and latest revision", async () => {
    const { service, owner, recipient } = fixtures();
    const original = await service.create(owner);
    const granted = await service.grantAccess(owner, original.id, recipient.email, original.revision);
    const content = documentContentSchema.parse({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Project brief", marks: [{ type: "bold" }] }] },
        { type: "orderedList", attrs: { start: 1, type: null }, content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
      ],
    });
    await service.update(recipient, original.id, { title: "Revised brief", content, revision: granted.revision });
    await expect(service.update(owner, original.id, { title: "Stale", revision: original.revision }))
      .rejects.toMatchObject({ statusCode: 409 });

    expect(await service.get(owner, original.id)).toMatchObject({
      title: "Revised brief",
      ownerId: owner.id,
      sharedWith: [{ id: recipient.id }],
      content,
    });
  });

  test("text import preserves line endings and treats markup as literal text", async () => {
    const { service, owner } = fixtures();
    const imported = await service.importText(owner, "Brief.TXT", Buffer.from("First\r\n\r\n<strong>Literal</strong>"));
    expect(imported.title).toBe("Brief");
    expect(imported.content.content).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "First" }] },
      { type: "paragraph" },
      { type: "paragraph", content: [{ type: "text", text: "<strong>Literal</strong>" }] },
    ]);
    await expect(service.importText(owner, "image.png", Buffer.from("text"))).rejects.toMatchObject({ statusCode: 415 });
    await expect(service.importText(owner, "invalid.txt", Buffer.from([0xff]))).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.importText(owner, "large.txt", Buffer.alloc(131_073))).rejects.toMatchObject({ statusCode: 413 });
  });

  test("validation rejects unsupported nodes and malformed lists", () => {
    for (const block of [
      { type: "image", attrs: { src: "https://example.com/file.png" } },
      { type: "bulletList", content: [{ type: "paragraph" }] },
      { type: "heading", attrs: { level: 5 } },
    ]) {
      expect(documentContentSchema.safeParse({ type: "doc", content: [block] }).success).toBe(false);
    }
  });
});
