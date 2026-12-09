import { sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "../../db";
import { ApiError, ErrorCode } from "../../errors/api-error";
import type { StorageService } from "../../lib/storage";
import { maxContentBytes, storedDocumentSchema, type StoredDocument } from "./schemas";
import type { DocumentStore } from "./service";

const idSchema = z.string().uuid();
const shareReferenceSchema = z.object({ organizationId: z.string().min(1) });

export function createMinioDocumentStore(storage: StorageService, db: DB, bucket: string): DocumentStore {
  const objects = storage.objects(bucket);
  let ready: Promise<void> | undefined;
  const prefix = (organizationId: string) => `organizations/${encodeURIComponent(organizationId)}/`;
  const sharePrefix = (userId: string) => `shared/${encodeURIComponent(userId)}/`;
  const key = (organizationId: string, id: string) => `${prefix(organizationId)}${id}.json`;
  const shareKey = (userId: string, id: string) => `${sharePrefix(userId)}${id}.json`;

  function ensureBucket() {
    if (bucket === storage.bucket) throw new ApiError(503, "Files and documents require separate MinIO buckets");
    ready ??= storage.ensureBucket(bucket).catch((error) => {
      ready = undefined;
      throw error;
    });
    return ready;
  }

  async function readJson<T>(objectKey: string, maxBytes: number, schema: z.ZodType<T>) {
    await ensureBucket();
    try {
      const stream = await objects.read(objectKey);
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of stream) {
        const buffer = Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > maxBytes) throw new Error("Stored object exceeds its size limit");
        chunks.push(buffer);
      }
      return schema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch (error) {
      if ((error as { code?: string }).code === "NoSuchKey") return null;
      throw error;
    }
  }

  async function read(organizationId: string, id: string) {
    const value = await readJson(key(organizationId, id), maxContentBytes + 256 * 1024, storedDocumentSchema);
    if (value && (value.id !== id || value.organizationId !== organizationId)) throw new Error("Document key mismatch");
    return value;
  }

  async function readShared(userId: string, id: string) {
    const reference = await readJson(shareKey(userId, id), 1024, shareReferenceSchema);
    return reference ? read(reference.organizationId, id) : null;
  }

  async function listDocuments(objectPrefix: string, find: (id: string) => Promise<StoredDocument | null>) {
    await ensureBucket();
    const documents: StoredDocument[] = [];
    let batch: Promise<StoredDocument | null>[] = [];

    async function collect() {
      for (const document of await Promise.all(batch)) {
        if (document) documents.push(document);
      }
      batch = [];
    }

    for await (const object of objects.list(objectPrefix)) {
      if (!object.name?.endsWith(".json")) continue;
      const id = object.name.slice(objectPrefix.length, -5);
      if (!idSchema.safeParse(id).success) continue;
      const pending = find(id);
      // Attach a rejection handler immediately while the listing stream yields.
      void pending.catch(() => {});
      batch.push(pending);
      if (batch.length === 8) await collect();
    }
    await collect();
    return documents;
  }

  async function usingStorage<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(503, "Document storage is unavailable", ErrorCode.EXTERNAL_SERVICE_ERROR, undefined,
        error instanceof Error ? error : undefined);
    }
  }

  function writeJson(objectKey: string, value: unknown) {
    return usingStorage(async () => {
      await ensureBucket();
      await objects.write(objectKey, Buffer.from(JSON.stringify(value)), "application/json");
    });
  }

  return {
    get: (organizationId, id) => usingStorage(() => read(organizationId, id)),
    getShared: (userId, id) => usingStorage(() => readShared(userId, id)),
    list: (organizationId) => usingStorage(() => listDocuments(prefix(organizationId), (id) => read(organizationId, id))),
    listShared: (userId) => usingStorage(() => listDocuments(sharePrefix(userId), (id) => readShared(userId, id))),
    put: (document) => writeJson(key(document.organizationId, document.id), document),
    indexShare: (userId, document) =>
      writeJson(shareKey(userId, document.id), { organizationId: document.organizationId }),

    // Use the document's workspace for the lock, including for external edits.
    withWriteLock(organizationId, id, write) {
      return db.transaction(async (transaction) => {
        const lockKey = `documents:${bucket}:${key(organizationId, id)}`;
        await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
        return write();
      });
    },
  };
}
