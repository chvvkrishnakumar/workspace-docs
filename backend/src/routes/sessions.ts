import type { FastifyInstance } from "fastify";
import { relations } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { pg } from "../db";
import {
  session,
  user,
  selectSessionSchema,
  insertSessionSchema,
  selectUserSchema,
} from "../db/schema";
import { createCrudRouter } from "../utils/crud/create-crud-router";

/**
 * Sessions resource — exists mainly to exercise the MANY-TO-ONE direction of
 * relation filtering: a session belongs to exactly one user, declared as a
 * Drizzle `one()` whose `fields`/`references` carry the join keys directly
 * (no reverse lookup needed).
 *
 *   GET /api/v1/sessions?filters={"user":{"email":{"$contains":"gmail"}}}
 *     → sessions whose user matches (EXISTS over the user table)
 *   GET /api/v1/sessions?with=user
 *     → each session with its user populated
 */
const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

// Scoped, relation-aware schema. Only the two tables + the one() relation are
// needed for `?with=user`; the join keys for filtering come from sessionRelations.
const relationalSchema = { user, session, sessionRelations };
const sessionDb = drizzle(pg, { schema: relationalSchema });

// The session `token` is a bearer credential — never expose it in responses.
// Omitting it from the schema makes the serializer strip it from every payload.
const sessionResponseSchema = selectSessionSchema.omit({ token: true }).extend({
  user: selectUserSchema.optional(),
});

export default async function sessionRoutes(fastify: FastifyInstance) {
  if (fastify.config.server.nodeEnv === "production") return;

  const sessionRouter = createCrudRouter({
    name: ["session", "sessions"],
    selectSchema: sessionResponseSchema,
    insertSchema: insertSessionSchema,
    patchSchema: insertSessionSchema.partial(),
    table: session,
    queryApi: sessionDb.query.session,
    // one(user) — powers both `?with=user` and `filters={"user":{...}}`.
    relations: sessionRelations,
    relationSchema: relationalSchema,
    tags: ["Sessions"],
    // Read-only: sessions are created/destroyed by Better Auth, not this API.
    enabled: { findMany: true, findOne: true, create: false, update: false, delete: false },
    searchConfig: { fields: ["ipAddress", "userAgent"] },
    // Don't allow filtering/sorting by the secret token even though it's a column.
    filterableFields: ["id", "userId", "ipAddress", "userAgent", "expiresAt", "createdAt", "updatedAt"],
    sortableFields: ["expiresAt", "createdAt", "updatedAt"],
    defaultSort: [{ field: "createdAt", order: "desc" }],
    authenticate: true,
    validateResponses: { success: true, error: false },
  });

  await fastify.register(sessionRouter);
}

// Autoload route prefix → /api/v1/sessions
export const autoPrefix = "/sessions";
