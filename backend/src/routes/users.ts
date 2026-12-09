import type { FastifyInstance, FastifyRequest } from "fastify";
import { relations } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { z } from "zod";
import { pg } from "../db";
import {
  user,
  session,
  account,
  selectUserSchema,
  insertUserSchema,
  patchUserSchema,
  selectSessionSchema,
  selectAccountSchema,
} from "../db/schema";
import { createCrudRouter } from "../utils/crud/create-crud-router";
import {
  createSingleResponseSchema,
  createResponseSchema,
} from "../utils/crud/schemas";
import { requireAuth } from "../middleware/auth";
import { ApiError } from "../errors/api-error";

async function requireOwnProfile(request: FastifyRequest<{
  Params: { id: string };
  Body: { email?: string };
}>) {
  if (request.params.id !== request.user?.id) throw ApiError.notFound("User");
  if (request.body.email !== undefined && request.body.email !== request.user.email) {
    throw ApiError.badRequest("Email changes are unavailable in profile settings");
  }
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Relations — defined HERE, in the resource's own route file.
 * ───────────────────────────────────────────────────────────────────────────
 * Why local instead of in src/db/schema?
 *  - Self-contained: a resource owns its relations + its response shape.
 *  - No circular imports: relations that span modules don't have to be wedged
 *    into a central barrel with fragile import ordering.
 *
 * Drizzle can only POPULATE a relation it knows about, so we build a *scoped*
 * Drizzle query API that is aware of these relations and pass it to the CRUD
 * router as `queryApi`. It reuses the same connection pool (`pg`); the global
 * `db` and `src/db/schema` are left untouched.
 *
 * Note: a `many(...)` side needs a matching `one(...)` on the other table that
 * declares the foreign key — that's why we define all three below.
 */
const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
}));

const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));

// Scoped schema = only the involved tables + their relations.
const relationalSchema = {
  user,
  session,
  account,
  userRelations,
  sessionRelations,
  accountRelations,
};

// Relation-aware query API over the SAME pool. `userDb.query.user` understands
// `with: { sessions: true }` etc.; the global `db` does not.
const userDb = drizzle(pg, { schema: relationalSchema });

// Relations the user resource exposes via `?with=`. Used by the custom /me
// route to validate requests (the CRUD engine derives this automatically).
const EXPOSED_RELATIONS = ["sessions", "accounts"] as const as string[];

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Response shape — relations exposed as OPTIONAL fields.
 * ───────────────────────────────────────────────────────────────────────────
 * Fastify compiles a route's response schema once, so it can't truly change
 * per request. Instead we declare every exposable relation as `.optional()`:
 *   - client does NOT ask for it  → field absent      → valid
 *   - client asks `?with=sessions`→ field populated   → valid
 * Zod strips keys it doesn't know about, so this schema is also the allow-list
 * of which relations may ever be returned. Add a relation here to expose it.
 */
const userResponseSchema = selectUserSchema.extend({
  sessions: z.array(selectSessionSchema).optional(),
  accounts: z.array(selectAccountSchema).optional(),
});

/**
 * User Routes
 *
 * Auto-generated CRUD (creation is handled by Better Auth, so POST is disabled):
 * - GET    /api/v1/users                 - List (filter, search, sort, paginate)
 * - GET    /api/v1/users?with=sessions   - List, eager-loading the sessions relation
 * - GET    /api/v1/users/facets/:field   - Distinct column values (filter dropdowns)
 * - GET    /api/v1/users/:id?with=accounts,sessions - Get one with relations
 * - PATCH  /api/v1/users/:id             - Update
 * - DELETE /api/v1/users/:id             - Delete
 */
export default async function userRoutes(fastify: FastifyInstance) {
  const production = fastify.config.server.nodeEnv === "production";
  fastify.get(
    "/me",
    {
      preHandler: requireAuth,
      schema: {
        tags: ["Users"],
        summary: "Get current user",
        description:
          "Get the authenticated user's profile. Pass ?with=sessions,accounts to include relations.",
        querystring: z.object({
          with: z.string().optional(),
        }),
        response: createResponseSchema({
          200: createSingleResponseSchema(userResponseSchema),
        }),
      },
    },
    async (request, reply) => {
      const userId = request.user?.id;
      if (!userId)
        return reply.code(401).send({
          statusCode: 401,
          message: "Unauthorized",
        });

      // Parse the same comma/space-separated `with` syntax the CRUD engine uses.
      const withParam = (request.query as { with?: string }).with;
      const withGraph = withParam
        ? Object.fromEntries(
            withParam
              .split(/[\s,]+/)
              .map((t) => t.trim())
              .filter(Boolean)
              .map((rel) => [rel, true])
          )
        : undefined;

      // Validate requested relations → clean 400 instead of a Drizzle 500.
      if (withGraph) {
        const unknown = Object.keys(withGraph).filter(
          (key) => !EXPOSED_RELATIONS.includes(key)
        );
        if (unknown.length > 0) {
          return reply.code(400).send({
            statusCode: 400,
            errorCode: "VALIDATION_ERROR",
            message: `Unknown relation '${unknown[0]}' for 'user'. Available relations: ${EXPOSED_RELATIONS.join(", ")}.`,
          });
        }
      }

      const result = await userDb.query.user.findFirst({
        where: (u, { eq }) => eq(u.id, userId),
        with: withGraph as any,
      });

      if (!result) {
        return reply.code(404).send({
          statusCode: 404,
          message: "User not found",
        });
      }

      return reply.send({ data: result });
    }
  );

  const userRouter = createCrudRouter({
    name: ["user", "users"],
    // Superset response schema with optional relations (see above).
    selectSchema: userResponseSchema,
    insertSchema: insertUserSchema,
    patchSchema: production ? patchUserSchema.omit({ emailVerified: true }).strict() : patchUserSchema,
    table: user,
    // Relation-aware query API so `?with=sessions` actually populates data.
    queryApi: userDb.query.user,
    // Powers relation hints in the generated Swagger docs.
    relations: userRelations,
    // Full relation map → lets `filters` narrow users BY a relation via EXISTS,
    // e.g. ?filters={"sessions":{"expiresAt":{"$gt":"..."}}}. Join keys for the
    // `many` sessions/accounts relations are resolved from their reverse one().
    relationSchema: relationalSchema,
    // Relations the client may request via `?with=`. Add a default here to
    // ALWAYS eager-load one, e.g. `with: { sessions: true }`.
    // with: { sessions: true },
    tags: ["Users"],
    enabled: {
      findMany: !production,
      findOne: !production,
      // Account creation goes through Better Auth (/api/auth/sign-up).
      create: false,
      update: true,
      delete: !production,
    },
    // Dynamic search across `name` and `email`. Omit `fields` to search every
    // string column automatically.
    searchConfig: { fields: ["name", "email"] },
    defaultSort: [{ field: "createdAt", order: "desc" }],
    // Secure by default: all user routes require an authenticated session.
    authenticate: true,
    preHandlers: production ? { update: requireOwnProfile } : undefined,
    softDelete: false,
    validateResponses: { success: true, error: false },
  });

  await fastify.register(userRouter);
}

// This sets the route prefix to /users (autoload picks this up)
export const autoPrefix = "/users";
