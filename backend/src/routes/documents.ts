import fastifyMultipart from "@fastify/multipart";
import { sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { user } from "../db/schema";
import { ApiError } from "../errors/api-error";
import { requireOrg } from "../middleware/rbac";
import { createMinioDocumentStore } from "../services/documents/minio-store";
import {
  createDocumentSchema,
  documentSchema,
  documentSummarySchema,
  grantAccessSchema,
  maxImportBytes,
  updateDocumentSchema,
} from "../services/documents/schemas";
import { createDocumentService, type DocumentActor } from "../services/documents/service";
import { createCrudRouter } from "../utils/crud/create-crud-router";
import { createSingleResponseSchema, errorResponseSchema, idParamSchema } from "../utils/crud/schemas";

const tags = ["Documents"];

function actor(request: FastifyRequest): DocumentActor {
  if (!request.user) throw new ApiError(401, "Please log in");
  const { id, name, orgId } = request.user;
  if (!orgId) throw new ApiError(403, "Select a workspace");
  return { id, name, orgId };
}

export default async function documentRoutes(fastify: FastifyInstance) {
  const { db, storage, config } = fastify;
  const store = createMinioDocumentStore(storage, db, config.storage.documentsBucket);
  const documents = createDocumentService(store, async (email) => {
    const [recipient] = await db.select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .where(sql`lower(${user.email}) = lower(${email})`)
      .limit(1);
    return recipient;
  });

  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const protectedRoute = [fastify.authenticate, requireOrg];
  const errors = {
    400: errorResponseSchema,
    401: errorResponseSchema,
    403: errorResponseSchema,
    404: errorResponseSchema,
    503: errorResponseSchema,
  };

  await app.register(createCrudRouter({
    name: ["document", "documents"],
    tags,
    selectSchema: documentSchema,
    listItemSchema: documentSummarySchema,
    insertSchema: createDocumentSchema,
    patchSchema: updateDocumentSchema,
    preHandlers: { findMany: requireOrg, findOne: requireOrg, create: requireOrg, update: requireOrg },
    rateLimit: { max: 180, timeWindow: "1 minute" },
    findManyHandler: (request) => documents.list(actor(request), request.query.page, request.query.limit),
    findOneHandler: async (request) => ({ data: await documents.get(actor(request), request.params.id) }),
    createHandler: async (request, reply) => {
      const data = await documents.create(actor(request), request.body.title);
      return reply.code(201).send({ data });
    },
    updateHandler: async (request) => ({
      data: await documents.update(actor(request), request.params.id, request.body),
    }),
  }));

  await app.register(fastifyMultipart, {
    limits: { fileSize: maxImportBytes + 1, files: 1, fields: 0, parts: 2 },
  });

  app.post("/import", {
    preHandler: protectedRoute,
    schema: {
      tags,
      summary: "Import a plain text document",
      description: "Send a UTF-8 .txt file (128 KB or smaller) as the multipart field named file.",
      consumes: ["multipart/form-data"],
      security: [{ bearerAuth: [] }],
      response: {
        ...errors,
        201: createSingleResponseSchema(documentSchema),
        413: errorResponseSchema,
        415: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    const file = await request.file();
    if (!file || file.fieldname !== "file") throw ApiError.badRequest("Send a text file as the file field");
    const bytes = await file.toBuffer();
    const data = await documents.importText(actor(request), file.filename, bytes);
    return reply.code(201).send({ data });
  });

  app.post("/:id/shares", {
    preHandler: protectedRoute,
    schema: {
      tags,
      summary: "Grant a registered user edit access",
      description: "An owner can grant access by email across workspaces. Repeating an existing grant is safe.",
      security: [{ bearerAuth: [] }],
      params: idParamSchema,
      body: grantAccessSchema,
      response: { ...errors, 200: createSingleResponseSchema(documentSchema), 409: errorResponseSchema },
    },
  }, async (request) => ({
    data: await documents.grantAccess(actor(request), request.params.id, request.body.email, request.body.revision),
  }));
}

export const autoPrefix = "/documents";
