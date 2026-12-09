import crypto from "node:crypto";
import type { Readable } from "node:stream";
import { Client } from "minio";
import { config } from "../config";
import { ApiError } from "../errors/api-error";

/**
 * Object storage (MinIO / S3-compatible).
 *
 * A thin, reusable wrapper around the MinIO client exposing the operations the
 * base needs — presigned upload/download URLs and delete — plus tenant-scoped
 * key helpers. The feature is optional: when storage isn't configured (no
 * MINIO_* env), `enabled` is false and any operation throws a clean 503 so the
 * rest of the API keeps working.
 *
 * Keys are namespaced by organization (`<orgId>/...`) so tenants can't read or
 * delete each other's objects — always go through `buildKey` / `assertTenantKey`.
 */

const s = config.storage;

const client: Client | null = s.enabled
  ? new Client({
      endPoint: s.endpoint,
      port: s.port,
      useSSL: s.useSSL,
      accessKey: s.accessKey,
      secretKey: s.secretKey,
      region: s.region,
    })
  : null;

function requireClient(): Client {
  if (!client) {
    throw new ApiError(
      503,
      "Object storage is not configured (set MINIO_* env vars)"
    );
  }
  return client;
}

/** Removes path-traversal / unsafe characters from a client-supplied filename. */
function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "file"
  );
}

export const storage = {
  enabled: s.enabled,
  bucket: s.bucket,

  /** Creates the configured bucket if it doesn't exist (called on startup). */
  async ensureBucket(bucket = s.bucket): Promise<void> {
    const c = requireClient();
    const exists = await c.bucketExists(bucket);
    if (!exists) {
      try {
        await c.makeBucket(bucket, s.region);
      } catch (error) {
        if ((error as { code?: string }).code !== "BucketAlreadyOwnedByYou") throw error;
      }
    }
  },

  /** Object operations for backend-only stores, separate from file sharing. */
  objects(bucket: string) {
    return {
      list: (prefix: string) => requireClient().listObjectsV2(bucket, prefix, true),
      read: (key: string) => requireClient().getObject(bucket, key),
      write: (key: string, body: Buffer, contentType: string) =>
        requireClient().putObject(bucket, key, body, body.length, { "Content-Type": contentType }),
    };
  },

  /**
   * Builds a tenant-scoped object key: `<orgId>/<prefix>/<uuid>-<filename>`.
   * `prefix` groups objects (e.g. "avatars", "uploads"); defaults to "uploads".
   */
  buildKey(orgId: string, filename: string, prefix = "uploads"): string {
    const safePrefix = prefix.replace(/[^a-zA-Z0-9/_-]+/g, "").replace(/^\/+|\/+$/g, "") || "uploads";
    return `${orgId}/${safePrefix}/${crypto.randomUUID()}-${sanitizeFilename(filename)}`;
  },

  /** Throws 403 unless the key belongs to the given organization. */
  assertTenantKey(orgId: string, key: string): void {
    if (!orgId || !key.startsWith(`${orgId}/`)) {
      throw new ApiError(403, "This object does not belong to your organization");
    }
  },

  /**
   * Streams a file directly into storage (proxy upload). Use for the
   * server-side `POST /files/upload`; prefer presigned URLs for large files /
   * high volume so bytes don't pass through the API.
   */
  putObject(
    key: string,
    stream: Readable | Buffer,
    contentType?: string
  ): Promise<unknown> {
    const metaData = contentType ? { "Content-Type": contentType } : undefined;
    // size omitted → MinIO streams with multipart upload internally.
    return requireClient().putObject(s.bucket, key, stream as Readable, undefined, metaData);
  },

  /** Presigned PUT URL for a direct browser→storage upload. */
  presignUpload(key: string, expiresSeconds = 300): Promise<string> {
    return requireClient().presignedPutObject(s.bucket, key, expiresSeconds);
  },

  /** Presigned GET URL for a time-limited download. */
  presignDownload(key: string, expiresSeconds = 300): Promise<string> {
    return requireClient().presignedGetObject(s.bucket, key, expiresSeconds);
  },

  /** Deletes an object. */
  removeObject(key: string): Promise<void> {
    return requireClient().removeObject(s.bucket, key);
  },

  /** Public (non-presigned) URL for a key, when MINIO_PUBLIC_URL is configured. */
  publicUrl(key: string): string | undefined {
    if (!s.publicUrl) return undefined;
    return `${s.publicUrl.replace(/\/+$/, "")}/${key}`;
  },
};

export type StorageService = typeof storage;
