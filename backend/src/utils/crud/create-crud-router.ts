// Modern CRUD router with modular handlers, type safety, and service integration
import type { PgTable } from "drizzle-orm/pg-core";
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { type ZodType, z } from "zod";
import { schemaRegistry } from "../../lib/swagger";
import { createRelationMap } from "../../lib/swagger/extractors/drizzle-relation-extractor";
import { getSimpleRelationMap } from "../../lib/swagger/extractors/simple-relation-extractor";
import type { SearchConfig } from "./query-builder";
import {
  CreateHandler,
  DeleteHandler,
  DistinctValuesHandler,
  FindManyHandler,
  FindOneHandler,
  UpdateHandler,
} from "./crud-handler";
import {
  createListResponseSchema,
  createSingleResponseSchema,
  errorResponseSchema,
  idParamSchema,
  queryStringSchema,
} from "./schemas";

// Types for config
export type PreHandler = (request: any, reply: any) => Promise<any> | any;

/**
 * Minimal shape of a Drizzle relational query API (`db.query.<table>`).
 * Typed structurally so any resource's relation-aware query builder satisfies
 * it without the engine having to know the concrete row type.
 */
export interface CrudQueryApi {
  findMany(args?: Record<string, any>): Promise<any[]>;
  findFirst(args?: Record<string, any>): Promise<any | undefined>;
}

/**
 * Per-resource rate-limit override. `false` disables limiting for the resource;
 * an object tunes the window. Applied on top of the global limiter in app.ts.
 */
export type CrudRateLimit =
  | false
  | {
      max?: number;
      timeWindow?: number | string;
    };

// Configuration interface for CRUD resources
export interface CrudResourceConfig<
  TSelect = any,
  TInsert = any,
  TPatch = any
> {
  // Resource information
  name: [string, string]; // [singular, plural]
  selectSchema: ZodType<TSelect>;
  insertSchema: ZodType<TInsert>;
  patchSchema: ZodType<TPatch>;
  table: PgTable;
  queryApi: CrudQueryApi;
  // Relations using Drizzle terminology
  with?: Record<
    string,
    | boolean
    | {
        columns?: Record<string, boolean>;
        with?: Record<string, any>; // Support nested relations
      }
  >;

  // Drizzle relations definition (e.g., organizationRelations)
  relations?: any;

  // The full relations map (the same object passed to drizzle({ schema })).
  // Enables filtering the parent BY a relation via `filters` (EXISTS subquery),
  // used to resolve join keys generically — including `many` relations whose
  // join lives on the child's reverse `one()`. Omit to disable relation filters.
  relationSchema?: Record<string, any>;

  // Route configuration
  tags?: string[];
  enabled?: {
    findMany?: boolean;
    findOne?: boolean;
    create?: boolean;
    update?: boolean;
    delete?: boolean;
    all?: boolean;
  };

  // Response validation configuration
  // true (default): validate both success and error responses
  // false: disable validation for all responses
  // object: control success/error separately
  validateResponses?:
    | boolean
    | {
        success?: boolean;
        error?: boolean;
      };

  // Query defaults
  defaultSort?: Array<{ field: string; order: "asc" | "desc" }>;
  defaultFilters?: Record<string, any>;
  // Dynamic search config. Omit `fields` to auto-search every string column.
  searchConfig?: SearchConfig;

  // Field allow-lists. Omit for the fully-dynamic default (every real column is
  // filterable/sortable). Provide a list to expose a stricter, explicit surface;
  // any field outside the list yields a clean 400 instead of leaking columns.
  filterableFields?: string[];
  sortableFields?: string[];

  // Rate limiting. `false` disables the limiter for this resource; an object
  // overrides the global window (configured in app.ts) for all of its routes.
  rateLimit?: CrudRateLimit;

  // Authentication
  // Can be a boolean (applies to all routes) or an object for granular control
  // Default: true (all routes require authentication)
  // Examples:
  //   authenticate: true                              // All routes require auth
  //   authenticate: false                             // No routes require auth
  //   authenticate: { all: false, create: true }      // Only create requires auth
  //   authenticate: { findMany: false, findOne: false } // List/read are public
  authenticate?:
    | boolean
    | {
        findMany?: boolean;
        findOne?: boolean;
        create?: boolean;
        update?: boolean;
        delete?: boolean;
        all?: boolean; // Override for all routes
      };
  preHandlers?: Record<string, PreHandler | PreHandler[]>;

  // Lifecycle handlers
  preFindMany?: PreHandler;
  postFindMany?: (data: any, request: any, reply: any) => Promise<any>;
  preFindOne?: PreHandler;
  postFindOne?: (data: any, request: any, reply: any) => Promise<any>;
  preCreate?: PreHandler;
  postCreate?: (data: any, request: any, reply: any) => Promise<any>;
  preUpdate?: PreHandler;
  postUpdate?: (data: any, request: any, reply: any) => Promise<any>;
  preDelete?: PreHandler;
  postDelete?: (data: any, request: any, reply: any) => Promise<any>;

  // Custom handlers
  findManyHandler?: any;
  findOneHandler?: any;
  createHandler?: any;
  updateHandler?: any;
  deleteHandler?: any;

  // Transformers
  transformRequest?: (data: any, req: any) => any;
  transformResponse?: (data: any, req: any) => any;

  // Options
  softDelete?: boolean;

  // Multi-tenancy. When set to a column name (e.g. "organizationId"), the engine
  // scopes EVERY operation to the caller's active organization
  // (`request.user.orgId`):
  //   - list/facets/get/update/delete only ever see/touch rows where
  //     <tenantField> = request.user.orgId  (cross-tenant IDs return 404)
  //   - create forces <tenantField> = request.user.orgId, ignoring the body
  // A request without an active organization gets a clean 403. The column must
  // exist on the table; omit `tenantField` for global (non-tenant) resources.
  // Tip: omit this column from your insertSchema (like id/createdAt) so clients
  // don't have to send it — the engine fills it in.
  tenantField?: string;

  // Service integration
  service?: any;
}

/** Resources backed by a service can reuse route registration and OpenAPI
 * without opting into Drizzle filters, relations, facets, or deletion. */
export type ServiceCrudResourceConfig<TSelect, TInsert, TPatch> = Pick<
  CrudResourceConfig<TSelect, TInsert, TPatch>,
  "name" | "selectSchema" | "insertSchema" | "patchSchema" | "tags" | "authenticate" | "preHandlers" | "rateLimit"
> & {
  listItemSchema: ZodType;
  findManyHandler: (request: FastifyRequest<{ Querystring: { page: number; limit: number } }>, reply: FastifyReply) => unknown;
  findOneHandler: (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => unknown;
  createHandler: (request: FastifyRequest<{ Body: TInsert }>, reply: FastifyReply) => unknown;
  updateHandler: (request: FastifyRequest<{ Params: { id: string }; Body: TPatch }>, reply: FastifyReply) => unknown;
};

const serviceListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function createCrudRouter<TSelect = any, TInsert = any, TPatch = any>(
  config: CrudResourceConfig<TSelect, TInsert, TPatch> | ServiceCrudResourceConfig<TSelect, TInsert, TPatch>
): FastifyPluginAsync {
  return async function crudPlugin(fastify: FastifyInstance) {
    // Use TypeProvider for better type inference
    const app = fastify.withTypeProvider<ZodTypeProvider>();

    const {
      name,
      selectSchema,
      insertSchema,
      patchSchema,
      authenticate,
      preHandlers,
    } = config;
    const database = "table" in config ? config : undefined;
    const service = "listItemSchema" in config ? config : undefined;
    const enabled = database
      ? database.enabled ?? { all: true }
      : { findMany: true, findOne: true, create: true, update: true };
    const serviceErrors = service
      ? { 401: errorResponseSchema, 403: errorResponseSchema, 503: errorResponseSchema }
      : {};

    const [singular, plural] = name;
    const tags = config.tags || [plural];

    // Per-route config consumed by the global @fastify/rate-limit plugin
    // (registered in app.ts). Spread onto each route only when overridden.
    const routeRateLimit =
      config.rateLimit === undefined
        ? undefined
        : ({ config: { rateLimit: config.rateLimit } } as const);

    // Automatically register schemas in the registry
    // Convert kebab-case to PascalCase: 'work-item-type' -> 'WorkItemType'
    const entityName = singular
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join("");

    // Register the main entity schema
    schemaRegistry.registerSchema(entityName, selectSchema);

    // Register input schemas
    schemaRegistry.registerSchema(`Create${entityName}Input`, insertSchema);
    schemaRegistry.registerSchema(`Update${entityName}Input`, patchSchema);

    // Extract relation info from Drizzle relations if provided
    let relationMap: Record<string, string> = {};
    if (database?.relations) {
      // Try to extract from Drizzle relations
      relationMap = createRelationMap(database.relations, entityName);

      // If that fails, use the simple relation map
      if (Object.keys(relationMap).length === 0) {
        relationMap = getSimpleRelationMap(entityName);
      }

      // Register relation map with schema registry
      if (Object.keys(relationMap).length > 0) {
        schemaRegistry.registerRelationMap(entityName, relationMap);
      }
    }

    // Create handler instances
    // Helper to check if authentication is required for a route
    const isAuthRequired = (
      action: "findMany" | "findOne" | "create" | "update" | "delete"
    ): boolean => {
      if (authenticate === undefined || authenticate === true) {
        return true;
      }
      if (authenticate === false) {
        return false;
      }
      // authenticate is an object
      if (typeof authenticate === "object" && authenticate !== null) {
        if (authenticate.all !== undefined) {
          return authenticate.all;
        }
        return authenticate[action] ?? true;
      }
      return true;
    };

    // Helper to apply auth preHandlers
    const getPreHandlers = (route: string): any[] => {
      const handlers: any[] = [];
      const actionMap: Record<
        string,
        "findMany" | "findOne" | "create" | "update" | "delete"
      > = {
        findMany: "findMany",
        findOne: "findOne",
        create: "create",
        update: "update",
        delete: "delete",
      };

      const action = actionMap[route];
      if (action && isAuthRequired(action)) {
        handlers.push(fastify.authenticate);
      }

      if (preHandlers?.[route]) {
        const preHandler = preHandlers[route];
        if (Array.isArray(preHandler)) {
          handlers.push(...preHandler);
        } else {
          handlers.push(preHandler);
        }
      }
      return handlers;
    };

    // GET /:resource - Find many
    if (enabled.all || enabled.findMany) {
      app.route({
        method: "GET",
        url: "/",
        schema: {
          tags,
          summary: `Get ${plural} list`,
          description: service
            ? `Retrieve a paginated list of accessible ${plural}`
            : `Retrieve a paginated list of ${plural} resources with optional filtering and sorting`,
          querystring: service ? serviceListQuerySchema : queryStringSchema,
          response: {
            200: createListResponseSchema(service?.listItemSchema ?? selectSchema),
            400: errorResponseSchema,
            500: errorResponseSchema,
            ...serviceErrors,
          },
          ...(isAuthRequired("findMany") && { security: [{ bearerAuth: [] }] }),
        },
        ...routeRateLimit,
        preHandler: getPreHandlers("findMany"),
        handler: config.findManyHandler || new FindManyHandler(database!, fastify).handle,
      });
    }

    // GET /:resource/facets/:field - Distinct column values for filter dropdowns
    if (database && (enabled.all || enabled.findMany)) {
      app.route({
        method: "GET",
        url: "/facets/:field",
        schema: {
          tags,
          summary: `Get distinct ${singular} field values`,
          description: `Return the distinct, non-null values of a single column. Use this to dynamically populate filter dropdowns and autocompletes. Supports an optional 'search' term and 'limit'.`,
          params: z.object({
            field: z.string().describe("Column name to get distinct values for"),
          }),
          querystring: z.object({
            search: z.string().optional(),
            limit: z.coerce.number().optional().default(50),
          }),
          response: {
            200: z.object({
              data: z.array(z.union([z.string(), z.number(), z.boolean()])),
            }),
            400: errorResponseSchema,
            500: errorResponseSchema,
          },
          ...(isAuthRequired("findMany") && { security: [{ bearerAuth: [] }] }),
        },
        ...routeRateLimit,
        preHandler: getPreHandlers("findMany"),
        handler: new DistinctValuesHandler(database, fastify).handle,
      });
    }

    // GET /:resource/:id - Find one
    if (enabled.all || enabled.findOne) {
      app.route({
        method: "GET",
        url: "/:id",
        schema: {
          tags,
          summary: `Get ${singular} by ID`,
          description: `Retrieve a specific ${singular} resource by its unique identifier`,
          params: idParamSchema,
          ...(!service && { querystring: z.object({
            with: z.string().optional().describe(
              "Comma-separated list of relations to include (e.g., 'inventory,product.thumbnails')"
            ),
          }) }),
          response: {
            200: createSingleResponseSchema(selectSchema),
            404: errorResponseSchema,
            500: errorResponseSchema,
            ...serviceErrors,
          },
          ...(isAuthRequired("findOne") && { security: [{ bearerAuth: [] }] }),
        },
        ...routeRateLimit,
        preHandler: getPreHandlers("findOne"),
        handler: config.findOneHandler || new FindOneHandler(database!, fastify).handle,
      });
    }

    // POST /:resource - Create
    if (enabled.all || enabled.create) {
      app.route({
        method: "POST",
        url: "/",
        schema: {
          tags,
          summary: `Create ${singular}`,
          description: `Create a new ${singular} resource`,
          body: insertSchema,
          response: {
            201: createSingleResponseSchema(selectSchema),

            400: errorResponseSchema,
            409: errorResponseSchema,
            500: errorResponseSchema,
            ...serviceErrors,
          },
          ...(isAuthRequired("create") && { security: [{ bearerAuth: [] }] }),
        },
        ...routeRateLimit,
        preHandler: getPreHandlers("create"),
        handler: config.createHandler || new CreateHandler(database!, fastify).handle,
      });
    }

    // PATCH /:resource/:id - Update
    if (enabled.all || enabled.update) {
      app.route({
        method: "PATCH",
        url: "/:id",
        schema: {
          tags,
          summary: `Update ${singular}`,
          description: `Update an existing ${singular} resource`,
          params: idParamSchema,
          body: patchSchema,
          response: {
            200: createSingleResponseSchema(selectSchema),

            400: errorResponseSchema,
            404: errorResponseSchema,
            409: errorResponseSchema,
            500: errorResponseSchema,
            ...serviceErrors,
          },
          ...(isAuthRequired("update") && { security: [{ bearerAuth: [] }] }),
        },
        ...routeRateLimit,
        preHandler: getPreHandlers("update"),
        handler: config.updateHandler || new UpdateHandler(database!, fastify).handle,
      });
    }

    // DELETE /:resource/:id - Delete
    if (database && (enabled.all || enabled.delete)) {
      app.route({
        method: "DELETE",
        url: "/:id",
        schema: {
          tags,
          summary: `Delete ${singular}`,
          description: `Delete an existing ${singular} resource`,
          params: idParamSchema,
          response: {
            204: z.null().describe("Successfully deleted"),

            404: errorResponseSchema,
            500: errorResponseSchema,
          },
          ...(isAuthRequired("delete") && { security: [{ bearerAuth: [] }] }),
        },
        ...routeRateLimit,
        preHandler: getPreHandlers("delete"),
        handler: database.deleteHandler || new DeleteHandler(database, fastify).handle,
      });
    }
  };
}
