import fastifyMultipart from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { storage } from "../lib/storage";
import { ApiError } from "../errors/api-error";
import { requireRole } from "../middleware/rbac";
import { errorResponseSchema } from "../utils/crud/schemas";

// Max size for the direct (proxy) upload. Larger files should use the presigned
// URL flow so the bytes don't pass through the API.
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

/**
 * Files — generic, domain-free object-storage endpoints (MinIO / S3-compatible).
 *
 * Uses the presigned-URL pattern: the client asks the API for a short-lived URL
 * and uploads/downloads directly to/from storage, so file bytes never stream
 * through the backend. Object keys are tenant-scoped to the caller's active
 * organization (`request.user.orgId`), so tenants are isolated.
 *
 * Typical flow:
 *   1. POST /files/presign-upload  { filename, contentType }  → { data: { key, url } }
 *   2. Client PUTs the file to `url`
 *   3. Store `key` on your resource (e.g. project.image = key)
 *   4. POST /files/presign-download { key }                   → { data: { url } }
 *   5. DELETE /files               { key }                    (owner/admin)
 *
 * All routes require authentication and an active organization.
 */
export default async function fileRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  // Multipart support for the direct upload route (scoped to this plugin).
  await fastify.register(fastifyMultipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  // Reject early with a clear 503 when storage isn't configured.
  app.addHook("preHandler", async () => {
    if (!storage.enabled) {
      throw new ApiError(503, "Object storage is not configured");
    }
  });

  app.route({
    method: "POST",
    url: "/upload",
    preHandler: [fastify.authenticate, requireRole()],
    schema: {
      tags: ["Files"],
      summary: "Upload a file directly (multipart)",
      description:
        "Streams a multipart/form-data file through the API into storage and returns its tenant-scoped key. Send the file as field `file`; optional text field `prefix` groups it. For large files prefer /presign-upload.",
      security: [{ bearerAuth: [] }],
      consumes: ["multipart/form-data"],
      response: {
        200: z.object({
          data: z.object({
            key: z.string(),
            size: z.number(),
            contentType: z.string().optional(),
            publicUrl: z.string().optional(),
          }),
        }),
        400: errorResponseSchema,
        403: errorResponseSchema,
        413: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const file = await request.file();
      if (!file) {
        throw ApiError.badRequest("No file provided (send it as field 'file')");
      }
      const prefix =
        typeof file.fields?.prefix === "object" &&
        file.fields.prefix &&
        "value" in file.fields.prefix
          ? String((file.fields.prefix as { value: unknown }).value)
          : undefined;

      const orgId = request.user!.orgId!;
      const key = storage.buildKey(orgId, file.filename, prefix);

      // Stream straight into storage; @fastify/multipart enforces the size cap.
      const info = await storage.putObject(key, file.file, file.mimetype);

      // If the cap was hit mid-stream the object is partial — clean it up.
      if (file.file.truncated) {
        await storage.removeObject(key).catch(() => {});
        throw new ApiError(
          413,
          `File exceeds the ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB limit`
        );
      }

      return reply.send({
        data: {
          key,
          size: (info as { size?: number })?.size ?? file.file.bytesRead,
          contentType: file.mimetype,
          publicUrl: storage.publicUrl(key),
        },
      });
    },
  });

  app.route({
    method: "POST",
    url: "/presign-upload",
    preHandler: [fastify.authenticate, requireRole()],
    schema: {
      tags: ["Files"],
      summary: "Get a presigned upload URL",
      description:
        "Returns a short-lived URL to PUT a file directly to storage, plus the tenant-scoped object key to persist on your resource.",
      security: [{ bearerAuth: [] }],
      body: z.object({
        filename: z.string().min(1),
        contentType: z.string().optional(),
        // Logical folder within the org namespace, e.g. "avatars".
        prefix: z.string().optional(),
        // Requested URL lifetime in seconds (1 min–24 h).
        expiresIn: z.coerce.number().min(60).max(86400).optional().default(300),
      }),
      response: {
        200: z.object({
          data: z.object({
            key: z.string(),
            url: z.string(),
            expiresIn: z.number(),
            publicUrl: z.string().optional(),
          }),
        }),
        400: errorResponseSchema,
        403: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const { filename, prefix, expiresIn } = request.body;
      const orgId = request.user!.orgId!;
      const key = storage.buildKey(orgId, filename, prefix);
      const url = await storage.presignUpload(key, expiresIn);
      return reply.send({
        data: { key, url, expiresIn, publicUrl: storage.publicUrl(key) },
      });
    },
  });

  app.route({
    method: "POST",
    url: "/presign-download",
    preHandler: [fastify.authenticate, requireRole()],
    schema: {
      tags: ["Files"],
      summary: "Get a presigned download URL",
      description:
        "Returns a short-lived URL to GET an object. The key must belong to the caller's organization.",
      security: [{ bearerAuth: [] }],
      body: z.object({
        key: z.string().min(1),
        expiresIn: z.coerce.number().min(60).max(86400).optional().default(300),
      }),
      response: {
        200: z.object({
          data: z.object({ url: z.string(), expiresIn: z.number() }),
        }),
        400: errorResponseSchema,
        403: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const { key, expiresIn } = request.body;
      storage.assertTenantKey(request.user!.orgId!, key);
      const url = await storage.presignDownload(key, expiresIn);
      return reply.send({ data: { url, expiresIn } });
    },
  });

  app.route({
    method: "DELETE",
    url: "/",
    // Deletion is a privileged action — restrict to org owners/admins.
    preHandler: [fastify.authenticate, requireRole("owner", "admin")],
    schema: {
      tags: ["Files"],
      summary: "Delete an object",
      description:
        "Permanently removes an object. The key must belong to the caller's organization.",
      security: [{ bearerAuth: [] }],
      body: z.object({ key: z.string().min(1) }),
      response: {
        204: z.null().describe("Deleted"),
        400: errorResponseSchema,
        403: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const { key } = request.body;
      storage.assertTenantKey(request.user!.orgId!, key);
      await storage.removeObject(key);
      return reply.code(204).send(null);
    },
  });
}

// Autoload prefix → routes mount under /api/v1/files
export const autoPrefix = "/files";
