# Backend Base

A reusable Fastify + Bun + Drizzle + Better Auth starter with a fully **dynamic, reusable CRUD engine**. Nothing is hardcoded per resource — you describe a table once and get list/read/create/update/delete plus dynamic filtering (including **filtering by relations**), search, sorting, pagination, relation-loading, and filter-dropdown population for free. Every client-supplied field is validated against an allow-list (clean `400`, never a `500`), and routes are rate-limited out of the box.

## Stack

- **Runtime:** Bun
- **HTTP:** Fastify 5 (+ Swagger UI, Helmet, CORS, Cookie)
- **DB:** PostgreSQL via Drizzle ORM
- **Auth:** Better Auth (email/password + Google OAuth, password reset email)
- **Validation:** Zod (request + response schemas, auto-generated from Drizzle)
- **Realtime:** Socket.IO (generic scaffold)

## Getting started

```bash
cp .env.example .env          # set DATABASE_URL etc.
bun install
bun run db:generate           # generate SQL from src/db/schema
bun run db:migrate            # apply migrations
bun run dev                   # http://localhost:3000  (docs at /documentation)
```

## Project layout

```
src/
  app.ts                 Fastify app assembly (plugins, swagger, error handler)
  server.ts              Entry point (+ Socket.IO)
  config/                Env parsing (Zod) + typed config
  db/                    Drizzle client + schema (auth only by default)
  lib/auth.ts            Better Auth config
  middleware/auth.ts     requireAuth / optionalAuth (session or Bearer token)
  errors/                ApiError + global error handler (Postgres-aware)
  utils/crud/            ★ The dynamic CRUD engine (incl. relation-resolver.ts)
  lib/swagger/           Auto OpenAPI generation from registered schemas
  routes/                Autoloaded route files (users.ts = relations + filtering;
                         sessions.ts = read-only many-to-one reference)
  socket/                Generic Socket.IO room/broadcast scaffold
```

## The dynamic CRUD engine

`createCrudRouter(config)` generates these routes for any table:

| Method | Path                | Purpose                                  |
|--------|---------------------|------------------------------------------|
| GET    | `/`                 | List (filters, search, sort, pagination) |
| GET    | `/facets/:field`    | Distinct values of a column (dropdowns)  |
| GET    | `/:id`              | Get one (with relations)                 |
| POST   | `/`                 | Create                                   |
| PATCH  | `/:id`              | Update                                   |
| DELETE | `/:id`              | Delete (soft-delete optional)            |

### Query parameters (list endpoint)

- **`filters`** — JSON object. Operators: `$eq $ne $gt $gte $lt $lte $between`,
  `$in $nin`, `$contains $startsWith $endsWith`, `$null $notNull`, and logical
  `$and $or $not`. A key may also name a **relation** (see
  [Filter the parent by a relation](#filter-the-parent-by-a-relation)).
  e.g. `?filters={"status":{"$in":["active","pending"]},"age":{"$gte":18}}`
  Timestamp columns accept ISO strings (`{"createdAt":{"$gte":"2026-01-01T00:00:00Z"}}`).
- **`search`** — free-text term. Matched case-insensitively across the
  resource's string columns automatically (or the columns you list in
  `searchConfig.fields`). e.g. `?search=alice`
- **`sort`** — `?sort=-createdAt` or `?sort=["name","-createdAt"]`
- **`page`** / **`limit`** — pagination (defaults 1 / 20)
- **`with`** — relations to include: `?with=author,comments.user`
  (comma/dot notation or JSON)

> **Field validation.** Every filter/sort field is checked against the table's
> columns before it reaches the database, so an unknown or disallowed field
> returns a clear `400` (e.g. *"Unknown or non-allowed field 'ssn'…"*) instead of
> a `500`. By default every real column is filterable/sortable; narrow that
> surface per resource with `filterableFields` / `sortableFields`.

### Filter dropdowns

`GET /facets/:field?search=&limit=` returns the distinct non-null values of any
column — use it to dynamically populate select/autocomplete filters on the
frontend. Nothing is hardcoded; it works for every resource and column.

## Adding a new resource

1. Create the table + Zod schemas in `src/db/schema/<module>/<table>.ts`:

   ```ts
   import { pgTable, uuid, text, timestamp } from "drizzle-orm/pg-core";
   import { createInsertSchema, createSelectSchema } from "drizzle-zod";

   export const post = pgTable("post", {
     id: uuid("id").primaryKey().defaultRandom(),
     title: text("title").notNull(),
     body: text("body"),
     authorId: uuid("author_id"),
     createdAt: timestamp("created_at").notNull().defaultNow(),
     updatedAt: timestamp("updated_at").notNull().defaultNow(),
   });
   export const selectPostSchema = createSelectSchema(post);
   export const insertPostSchema = createInsertSchema(post).omit({ id: true, createdAt: true, updatedAt: true });
   export const patchPostSchema = insertPostSchema.partial();
   ```

2. Export it from `src/db/schema/index.ts` (and relations, if any).

3. Create `src/routes/posts.ts`:

   ```ts
   import type { FastifyInstance } from "fastify";
   import { db } from "../db";
   import { post, selectPostSchema, insertPostSchema, patchPostSchema } from "../db/schema";
   import { createCrudRouter } from "../utils/crud/create-crud-router";

   export default async function postRoutes(fastify: FastifyInstance) {
     await fastify.register(createCrudRouter({
       name: ["post", "posts"],
       selectSchema: selectPostSchema,
       insertSchema: insertPostSchema,
       patchSchema: patchPostSchema,
       table: post,
       queryApi: db.query.post,
       searchConfig: { fields: ["title", "body"] }, // omit to search all string cols
       with: { author: true },                       // default relations to load
       authenticate: true,                           // or { findMany: false, ... }
     }));
   }
   export const autoPrefix = "/posts";
   ```

4. `bun run db:generate && bun run db:migrate`. Done — `/api/v1/posts` is live and documented at `/documentation`.

### Selected config options

| Option | Type | Purpose |
|--------|------|---------|
| `name` | `[singular, plural]` | resource names (also the OpenAPI tag/prefix) |
| `table` / `queryApi` | `PgTable` / `db.query.<t>` | the Drizzle table + (relation-aware) query API |
| `selectSchema` / `insertSchema` / `patchSchema` | `ZodType` | response / create / update validation |
| `enabled` | `{ findMany, findOne, create, update, delete, all }` | turn routes on/off |
| `authenticate` | `boolean \| { …per-route }` | require auth (default `true`) |
| `searchConfig` | `{ fields?: string[] }` | columns for `?search=` (default: all string cols) |
| `filterableFields` / `sortableFields` | `string[]` | narrow which columns `filters` / `sort` may use (default: all) |
| `defaultSort` / `defaultFilters` | — | applied when the request omits them |
| `with` | `Record<string, …>` | relations to **always** eager-load |
| `relations` | Drizzle `relations()` | enables `?with=` + swagger relation hints |
| `relationSchema` | `Record<string, any>` | the full relations map → enables **filtering by relations** |
| `rateLimit` | `false \| { max?, timeWindow? }` | per-resource rate-limit override |
| `softDelete` | `boolean` | `DELETE` sets `deletedAt` instead of removing the row |
| `tenantField` | `string` | column to scope every op by the caller's active org (multi-tenancy) |

## Multi-tenancy & RBAC

The base is a multi-tenant SaaS starter built on **Better Auth's organization
plugin**. A user belongs to one or more **organizations** (`organization`,
`member`, `invitation` tables); a session has an **active organization**
(`session.active_organization_id`), and each membership carries a **role**.

After authentication, `request.user` carries the resolved tenant context:

```ts
request.user = { id, email, name, isActive, orgId?, role? }
//                                            ▲ active org   ▲ membership role
```

`orgId`/`role` come from the active-org membership (falling back to the user's
first membership). **Users register without an organization** — `orgId`/`role`
are `undefined` until, after logging in, they either create one
(`POST /api/auth/organization/create`, becoming its `owner`) or accept an invite
to join an existing org (as `member`). They may create their own org later too.
A `session.create` hook in `src/lib/auth.ts` then auto-selects their first
membership as the active org on login.

Org management is handled entirely by Better Auth's organization plugin and
**documented in Swagger** under the *Organizations* tag (so Orval generates
frontend hooks): create/update/delete org, invite/accept/cancel invitations
(invites email via `sendInvitationEmail`), update-member-role, remove-member,
leave, set-active, list. Default roles are `owner`/`admin`/`member`.

**Consistent envelope.** Better Auth returns raw bodies, so the plugin
(`plugins/better-auth.ts`) normalises **org** responses into the same envelope as
the CRUD engine — `{ data }` for a single resource, `{ data, meta }` (full-list
pagination meta) for a list. All other auth endpoints (sign-in/up, get-session,
…) are left raw, so Better Auth's own client still works for them. Because org
responses are reshaped, consume the org endpoints via the documented /
Orval-generated client, **not** `authClient.organization.*`.

### Tenant-scoped resources (`tenantField`)

Set `tenantField` to the resource's org column and the CRUD engine enforces
isolation on **every** operation — list, `facets`, get, create, update, delete:

```ts
createCrudRouter({
  name: ["project", "projects"],
  table: project,
  tenantField: "organizationId", // ← the only line needed for isolation
  // ...selectSchema / insertSchema (omit organizationId, see below) / patchSchema
});
```

- **list / facets** → `WHERE organizationId = request.user.orgId` is AND-ed in
  and **cannot** be overridden by client `filters` (unlike `defaultFilters`).
- **get / update / delete** → a row from another org reads as `404`.
- **create** → `organizationId` is forced to the caller's org (body value
  ignored), so rows can't be planted in another tenant.
- No active org on the request → clean `403`.

> **Schema tip.** Omit the tenant column from your `insertSchema` (just like
> `id`/`createdAt`) so clients don't send it — the engine fills it in. Keep it in
> `selectSchema`. The column must be a real column on the table.

### Role-based authorization (`requireRole`)

`requireRole(...roles)` (in `src/middleware/rbac.ts`) is a preHandler that runs
after auth and checks the membership role. Restrict writes to admins/owners:

```ts
import { requireRole } from "../middleware/rbac";

createCrudRouter({
  name: ["project", "projects"],
  table: project,
  tenantField: "organizationId",
  authenticate: true, // engine adds fastify.authenticate to every route
  preHandlers: {
    create: requireRole("owner", "admin"),
    update: requireRole("owner", "admin"),
    delete: requireRole("owner", "admin"),
  },
});
```

On a custom route: `{ preHandler: [fastify.authenticate, requireRole("admin")] }`.
`requireRole()` with no args (exported as `requireOrg`) just requires any
membership. Roles default to Better Auth's `owner`/`admin`/`member`; customise
via the plugin's `roles`/`ac` options in `src/lib/auth.ts`.

## Relations & nesting

Relations are defined **in the resource's own route file**, not in the central
schema. This keeps each resource self-contained and avoids cross-module circular
imports. `src/routes/users.ts` is the reference implementation. Two independent
layers are involved:

| Layer        | What it does                                  | How                                                     |
|--------------|-----------------------------------------------|---------------------------------------------------------|
| **Populate** | Lets Drizzle *load* the related rows          | local `relations()` + a scoped `drizzle(pg, { schema })` passed as `queryApi` |
| **Expose**   | Lets the relation *survive* response validation | declare it as an `.optional()` field on the response schema |

The scoped Drizzle instance reuses the same connection pool (`pg`); the global
`db` and `src/db/schema` are never touched.

```ts
// 1. Define relations locally (a `many` side needs a matching `one` on the other table)
const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
}));
const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

// 2. Scoped, relation-aware query API over the same pool
const userDb = drizzle(pg, { schema: { user, session, account, userRelations, sessionRelations } });

// 3. Response schema = base + relations as OPTIONAL fields (this is also the allow-list)
const userResponseSchema = selectUserSchema.extend({
  sessions: z.array(selectSessionSchema).optional(),
  accounts: z.array(selectAccountSchema).optional(),
});

createCrudRouter({ /* ... */ queryApi: userDb.query.user, selectSchema: userResponseSchema });
```

### Requesting relations

Relations are **opt-in per request** via the `?with=` query param — on the list
route, the `:id` route, and `/me`. The `:id` path param selects *which* record;
`?with=` selects *which relations* to populate. They combine freely.

```
GET /api/v1/users                          → no relations
GET /api/v1/users?with=sessions            → each user gets sessions[]
GET /api/v1/users?with=sessions,accounts   → multiple relations
GET /api/v1/users/{id}?with=accounts       → single record + relation
GET /api/v1/users/me?with=sessions
```

To always eager-load a relation instead of opt-in, set a default in the config:
`with: { sessions: true }`.

### Nesting (relation-of-a-relation)

Use **dot notation** to load deeper. `user → sessions → somethingElse`:

```
GET /api/v1/users?with=sessions.somethingElse
→ { sessions: { with: { somethingElse: true } } }   (built automatically)
```

Each hop needs all three: the relation defined in the scoped schema, the field
declared on that level's response schema, and the client requesting it. **Nesting
is never automatic and never infinite** — Drizzle loads *only* what the `with`
string names, and the Zod schemas are a hard ceiling: any relation field not
declared is silently stripped. So even `?with=sessions.user.sessions` only goes
as deep as your schemas allow.

> ⚠️ Don't make two response schemas reference each other (`user → session → user`).
> That's a code-level circular reference / infinite TS type, not a runtime data
> loop. Keep relation fields flat + optional and expose only the depth you want;
> use `z.lazy()` only for genuinely self-referential trees.

> Note: `?with=` only *includes* related rows — it does not *filter the parent*
> by a relation's fields. That is a separate, opt-in feature (below).

## Filter the parent by a relation

A `filters` key can name a **declared relation** instead of a column. It compiles
to a correlated `EXISTS` subquery that **narrows the parent rows** — it loads
**zero** child rows (so it's payload-free and works without `?with=`). Filtering
and populating are independent: you can filter by `sessions` even if `sessions`
never appears in the response.

```
GET /api/v1/users?filters={"sessions":{"expiresAt":{"$gt":"2026-06-18T00:00:00Z"}}}
→ users who have a matching session (the sessions[] array is NOT in the response)
```

The nested conditions are evaluated against the **child** table and validated
against *its* allow-list, so an unknown child column also returns a clean `400`.
Multiple conditions inside one relation block apply to the **same** child row.

### Array quantifiers (`one`-to-`many` relations)

There is no array indexing — you describe a predicate over the related set:

| Syntax                                            | Meaning                              | SQL            |
|---------------------------------------------------|--------------------------------------|----------------|
| `{ "sessions": { …cond } }`                       | **any** child matches *(default)*    | `EXISTS`       |
| `{ "sessions": { "$every": { …cond } } }`         | has children **and all** match       | `EXISTS … AND NOT EXISTS(violating)` |
| `{ "sessions": { "$none": { …cond } } }`          | **no** child matches                 | `NOT EXISTS`   |

Relations compose with everything else — columns, `search`, and `$and`/`$or`/`$not`:

```jsonc
{ "emailVerified": false, "sessions": { "expiresAt": { "$gt": "2026-06-18T00:00:00Z" } } }
{ "$or": [ { "accounts": { "providerId": "google" } }, { "sessions": { "ipAddress": { "$notNull": true } } } ] }
```

### Enabling it

Relation filtering works in **both** directions and resolves join keys
generically from your Drizzle `relations()` — nothing is hardcoded:

- **many-to-one** (`/sessions` filtered by its `user`): the `one()` relation
  carries `fields`/`references`, so the join is read directly.
- **one-to-many** (`/users` filtered by `sessions`): the parent's `many()` side
  has no keys, so they're recovered from the child's reverse `one()`.

To turn it on, pass the full relations map (the same object you give to
`drizzle({ schema })`) as `relationSchema` on the CRUD config:

```ts
const relationalSchema = { user, session, account, userRelations, sessionRelations, accountRelations };
const userDb = drizzle(pg, { schema: relationalSchema });

createCrudRouter({
  /* ... */
  queryApi: userDb.query.user,
  relations: userRelations,        // already used for ?with= and swagger
  relationSchema: relationalSchema, // ← enables filtering BY relations
});
```

`src/routes/sessions.ts` is the reference for the **many-to-one** side (it also
shows hiding a sensitive column: the session `token` is omitted from the response
schema and excluded from `filterableFields`/`sortableFields`).

## Example requests, responses & types

### List with filters, search, sort, pagination

```
GET /api/v1/users?search=alice&filters={"emailVerified":true}&sort=-createdAt&page=1&limit=20
```

```jsonc
{
  "data": [
    {
      "id": "0e7b...",
      "name": "Alice",
      "email": "alice@example.com",
      "emailVerified": true,
      "image": null,
      "createdAt": "2026-06-17T10:00:00.000Z",
      "updatedAt": "2026-06-17T10:00:00.000Z"
    }
  ],
  "meta": {
    "totalItems": 1,
    "itemCount": 1,
    "itemsPerPage": 20,
    "totalPages": 1,
    "currentPage": 1
  }
}
```

### Single record with a relation

```
GET /api/v1/users/0e7b...?with=sessions
```

```jsonc
{
  "data": {
    "id": "0e7b...",
    "name": "Alice",
    "email": "alice@example.com",
    "emailVerified": true,
    "image": null,
    "createdAt": "2026-06-17T10:00:00.000Z",
    "updatedAt": "2026-06-17T10:00:00.000Z",
    "sessions": [
      {
        "id": "sess_...",
        "token": "…",
        "userId": "0e7b...",
        "expiresAt": "2026-06-24T10:00:00.000Z",
        "ipAddress": "127.0.0.1",
        "userAgent": "Mozilla/5.0",
        "createdAt": "2026-06-17T10:00:00.000Z",
        "updatedAt": "2026-06-17T10:00:00.000Z"
      }
    ]
  }
}
```

### Distinct values (filter dropdowns)

```
GET /api/v1/users/facets/name?search=al&limit=10
→ { "data": ["Alice", "Albert"] }
```

### Error shape (uniform for every endpoint)

```jsonc
{
  "statusCode": 400,
  "errorCode": "VALIDATION_ERROR",
  "message": "email already exists",
  "errors": [
    { "field": "email", "message": "Invalid email", "code": "invalid_string", "path": ["email"] }
  ]
}
```

### Inferred TypeScript types

All types are derived from the Zod schemas — no hand-written DTOs:

```ts
import type { z } from "zod";

type User = z.infer<typeof selectUserSchema>;
// { id: string; name: string; email: string; emailVerified: boolean;
//   image: string | null; createdAt: string | Date; updatedAt: string | Date }

type UserWithRelations = z.infer<typeof userResponseSchema>;
// User & { sessions?: Session[]; accounts?: Account[] }   ← relations are optional

type ListResponse = { data: UserWithRelations[]; meta: PaginationMeta };
type SingleResponse = { data: UserWithRelations };
```

The full live, typed contract (every route, query param, and response shape) is
browsable at **`/documentation`** (OpenAPI/Swagger UI) when the server is running.

## Auth

Better Auth is mounted at `/api/auth/*` (sign-up, sign-in, sign-out, reset
password, OAuth). Protect any route with the `authenticate` config flag or the
`requireAuth` preHandler; `request.user` is populated from the session cookie or
an `Authorization: Bearer <session-token>` header.

The **organization plugin** adds `/api/auth/organization/*` (create org, invite
member, accept invite, set-active, list, …). On login the active org defaults to
the user's first membership; `request.user.orgId` / `.role` are resolved from it
and drive [tenant scoping & RBAC](#multi-tenancy--rbac).

## Rate limiting

A global limiter (`@fastify/rate-limit`) is applied to every route. It's
configured by env and overridable per resource. Over-limit requests get a `429`
with `Retry-After` and `x-ratelimit-*` headers.

```bash
RATE_LIMIT_ENABLED=true     # set false to disable entirely (default true)
RATE_LIMIT_MAX=100          # requests per window (default 100)
RATE_LIMIT_WINDOW="1 minute"# window (default "1 minute")
```

Per resource, override or disable it on the CRUD config:

```ts
createCrudRouter({ /* ... */ rateLimit: { max: 20, timeWindow: "1 minute" } });
createCrudRouter({ /* ... */ rateLimit: false }); // exempt this resource
```

## File storage (MinIO / S3-compatible)

Optional object storage via the `minio` client. Configure `MINIO_*` env (see
`.env.example`); when unset the feature is disabled and `/files` returns `503`.
The client is decorated as `fastify.storage` (helpers in `src/lib/storage.ts`).

Every object key is **tenant-scoped** to `request.user.orgId` (`<orgId>/<prefix>/
<uuid>-<filename>`), so organizations are isolated. Two upload styles are
supported (all routes require auth + an active org):

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/v1/files/upload` | **Direct** multipart upload (field `file`, optional `prefix`) → `{ data: { key, size, contentType } }` |
| POST | `/api/v1/files/presign-upload` | **Presigned** — `{ filename, contentType?, prefix? }` → `{ data: { key, url } }`, then client `PUT`s to `url` |
| POST | `/api/v1/files/presign-download` | `{ key }` → `{ data: { url } }` (key must belong to your org) |
| DELETE | `/api/v1/files` | `{ key }` → `204` (owner/admin only) |

- **Direct** (`/upload`): one request, file streams through the API into storage
  (cap `MAX_UPLOAD_BYTES`, default 25 MB). Simplest to consume — good for images.
- **Presigned** (`/presign-upload`): bytes go browser→storage directly; best for
  large files / high volume. Persist the returned `key` on your resource, then
  fetch with `/presign-download`.

Tie cleanup to the owning resource with the CRUD engine's `postDelete` hook
(remove the object when the row is deleted).
