// Modular CRUD handler classes for better maintainability
import {
  asc,
  eq,
  getTableColumns,
  isNotNull,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import type { FastifyReply, FastifyRequest, RouteHandlerMethod } from "fastify";
import { ApiError, ErrorCode, handleDatabaseError } from "../../errors/api-error";
import { extractDrizzleRelations } from "../../lib/swagger/extractors/drizzle-relation-extractor";
import {
  normalizeIsoDates,
  serializeDatesToIso,
} from "../../lib/normalizeDates";
import type { CrudResourceConfig } from "./create-crud-router";
import {
  buildOrderBy,
  buildPaginationMeta,
  buildSearch,
  buildWhere,
  combineConditions,
  countWithFilters,
  resolveAllowedColumns,
} from "./query-builder";
import { resolveRelationFilters } from "./relation-resolver";

// Build a Drizzle "with" object from client param and merge with default config
function buildWithFromParam(
  withParam?: string,
  defaultWith?: Record<string, any>
) {
  let parsed: any = undefined;
  if (withParam && typeof withParam === "string") {
    try {
      // Try JSON first
      parsed = JSON.parse(withParam);
    } catch {
      // Fallback: comma/space separated paths with dot notation for nesting
      const root: Record<string, any> = {};
      const tokens = withParam
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      for (const token of tokens) {
        const parts = token.split(".").filter(Boolean);
        if (parts.length === 0) continue;
        let cursor: any = root;
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          const isLeaf = i === parts.length - 1;
          if (isLeaf) {
            cursor[part] = true;
          } else {
            cursor[part] = cursor[part] || { with: {} };
            cursor = cursor[part].with;
          }
        }
      }
      parsed = root;
    }
  }

  if (!defaultWith) return parsed;
  if (!parsed) return defaultWith;

  // Deep merge where client param overrides/enables additional relations
  const merge = (a: any, b: any): any => {
    if (b === undefined) return a;
    if (typeof a !== "object" || a === null) return b;
    if (typeof b !== "object" || b === null) return b;
    const out: any = Array.isArray(a) ? [...a] : { ...a };
    for (const key of Object.keys(b)) {
      if (key === "with" && a.with && b.with) {
        out.with = merge(a.with, b.with);
      } else if (
        typeof a[key] === "object" &&
        a[key] !== null &&
        typeof b[key] === "object" &&
        b[key] !== null &&
        ("with" in a[key] ||
          "with" in b[key] ||
          "columns" in a[key] ||
          "columns" in b[key])
      ) {
        out[key] = merge(a[key], b[key]);
      } else {
        out[key] = b[key];
      }
    }
    return out;
  };

  return merge(defaultWith, parsed);
}

// Type definitions for better type safety
export interface QueryParams {
  filters?: string;
  sort?: Array<{ field: string; order: "asc" | "desc" }>;
  page: number;
  limit: number;
  search?: string;
  with?: string; // client-provided relation graph (string, JSON, comma/space-separated)
}

export interface IdParams {
  id: string;
}

export interface CrudRequestBody {
  [key: string]: any;
}

export interface UserContext {
  id?: string; // Auth middleware sets `id`
  userId?: string;
  email: string;
  isActive: boolean;
}

export interface ServiceContext {
  userId?: string;
  correlationId?: string;
  user?: UserContext; // Full user object for services that need it
  [key: string]: any;
}

export abstract class BaseCrudHandler<
  TSelect = unknown,
  TInsert = unknown,
  TPatch = unknown
> {
  constructor(
    protected config: CrudResourceConfig<TSelect, TInsert, TPatch>,
    protected fastify: any
  ) {}

  /**
   * The table's columns keyed by name. The CRUD engine reads columns
   * dynamically (`id`, audit fields, a client-supplied facet field), which a
   * bare `PgTable` type doesn't expose — this is the single typed accessor.
   */
  protected get cols(): Record<string, AnyColumn> {
    return getTableColumns(this.config.table) as Record<string, AnyColumn>;
  }

  protected async runPreHandler(
    handler: Function | undefined,
    request: FastifyRequest,
    reply: FastifyReply
  ) {
    if (typeof handler === "function") {
      await handler(request, reply);
    }
  }

  protected async runPostHandler<T>(
    handler: Function | undefined,
    data: T,
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<T> {
    if (typeof handler === "function") {
      return await handler(data, request, reply);
    }
    return data;
  }

  protected logOperation(
    request: FastifyRequest,
    operation: string,
    details?: any
  ) {
    request.log.info(
      {
        correlationId: request.context?.correlationId,
        operation: `${this.config.name[0]}:${operation}`,
        ...details,
      },
      `${operation} operation on ${this.config.name[0]}`
    );
  }

  protected buildServiceContext(request: FastifyRequest): ServiceContext {
    const user = request.user as UserContext | undefined;
    return {
      userId: user?.userId || user?.id, // Support both userId and id fields
      correlationId: request.context?.correlationId,
      user, // Pass the full user object for services that need it
    };
  }

  /**
   * Top-level relation names the resource exposes, derived from the configured
   * Drizzle `relations` and any default `with`. Empty when not declared.
   */
  protected availableRelations(): string[] {
    const set = new Set<string>();
    if (this.config.relations) {
      for (const rel of extractDrizzleRelations(this.config.relations)) {
        set.add(rel.field);
      }
    }
    if (this.config.with) {
      Object.keys(this.config.with).forEach((key) => set.add(key));
    }
    return [...set];
  }

  /**
   * Validates a client-provided `with` graph against known relations and throws
   * a clear 400 instead of letting Drizzle fail with a cryptic internal error.
   * Only the top level is checked here; deeper unknowns are caught at query time.
   */
  protected assertValidRelations(withGraph: Record<string, any> | undefined) {
    if (!withGraph || typeof withGraph !== "object") return;
    const available = this.availableRelations();
    // If the resource didn't declare its relations, we can't validate — let the
    // query run and rely on isRelationError() to translate any failure.
    if (available.length === 0) return;
    for (const key of Object.keys(withGraph)) {
      if (!available.includes(key)) {
        throw ApiError.badRequest(
          `Unknown relation '${key}' for '${this.config.name[0]}'. ` +
            `Available relations: ${available.join(", ") || "none"}.`
        );
      }
    }
  }

  /** Detects Drizzle's internal "unknown relation" failure. */
  protected isRelationError(error: unknown): boolean {
    const message = (error as { message?: string })?.message || "";
    return message.includes("referencedTable");
  }

  /**
   * Multi-tenancy guard. When the resource declares a `tenantField`, returns a
   * `<tenantField> = request.user.orgId` condition to AND into every query so a
   * caller can only ever see/touch rows in their active organization. Returns
   * undefined for non-tenant resources. Throws 403 when an active org is
   * required but missing, or 500 if the column is misconfigured.
   */
  protected tenantCondition(request: FastifyRequest): SQL | undefined {
    const field = this.config.tenantField;
    if (!field) return undefined;

    const column = this.cols[field];
    if (!column) {
      throw ApiError.internal(
        `tenantField '${field}' is not a column on '${this.config.name[0]}'`
      );
    }

    const orgId = (request.user as { orgId?: string } | undefined)?.orgId;
    if (!orgId) {
      throw new ApiError(
        403,
        "No active organization for this request",
        ErrorCode.FORBIDDEN
      );
    }
    return eq(column, orgId);
  }

  /**
   * Forces the tenant column on a create/update payload to the caller's active
   * organization (ignoring any client-supplied value), so rows can never be
   * written into another tenant. No-op for non-tenant resources.
   */
  protected applyTenantToData(
    data: CrudRequestBody,
    request: FastifyRequest
  ): CrudRequestBody {
    const field = this.config.tenantField;
    if (!field) return data;
    const orgId = (request.user as { orgId?: string } | undefined)?.orgId;
    if (!orgId) {
      throw new ApiError(
        403,
        "No active organization for this request",
        ErrorCode.FORBIDDEN
      );
    }
    return { ...data, [field]: orgId };
  }
}

export class FindManyHandler<TSelect, TInsert, TPatch> extends BaseCrudHandler<
  TSelect,
  TInsert,
  TPatch
> {
  handle: RouteHandlerMethod = async (request, reply) => {
    try {
      await this.runPreHandler(this.config.preFindMany, request, reply);

      const {
        filters,
        sort,
        page,
        limit,
        search,
        with: withParam,
      } = request.query as QueryParams;

      this.logOperation(request, "findMany", {
        page,
        limit,
        hasFilters: !!filters,
        hasSearch: !!search,
      });

      let parsedFilters: Record<string, any>;
      try {
        parsedFilters = filters
          ? JSON.parse(filters)
          : this.config.defaultFilters || {};
      } catch (_error) {
        throw ApiError.badRequest("Invalid filter JSON format");
      }

      const sortData = sort ||
        this.config.defaultSort || [
          { field: "createdAt", order: "desc" as const },
        ];

      // Resolve allow-lists once: client-supplied filter/sort fields are
      // validated against these (defaults to every real column unless the
      // resource narrows it via filterableFields/sortableFields).
      const allowedFilters = resolveAllowedColumns(
        this.config.table,
        this.config.filterableFields
      );
      const allowedSort = resolveAllowedColumns(
        this.config.table,
        this.config.sortableFields
      );
      // Server-controlled default sort fields are always permitted.
      for (const { field } of this.config.defaultSort ?? []) {
        allowedSort.add(field);
      }

      // Resolve relation join targets so a filter key naming a declared
      // relation compiles to an EXISTS subquery (parent filtered BY relation).
      const relationFilters = resolveRelationFilters(
        this.config.table,
        this.config.relations,
        this.config.relationSchema
      );

      // Build query using shared utilities. Filters, the dynamic search clause,
      // and the tenant scope are combined with AND so all narrow the result set.
      // The tenant condition is unconditional and cannot be overridden by client
      // filters (unlike defaultFilters).
      const where = combineConditions([
        this.tenantCondition(request),
        buildWhere(
          this.config.table,
          parsedFilters,
          allowedFilters,
          relationFilters.size ? relationFilters : undefined
        ),
        buildSearch(this.config.table, search, this.config.searchConfig),
      ]);
      const orderByClause = buildOrderBy(
        this.config.table,
        sortData,
        allowedSort
      );
      const withGraph = buildWithFromParam(withParam, this.config.with);
      this.assertValidRelations(withGraph);
      const items = await this.config.queryApi.findMany({
        where,
        limit,
        offset: (page - 1) * limit,
        with: withGraph,
        ...(orderByClause && { orderBy: orderByClause }),
      });

      // Get total count for pagination
      const totalItems = await countWithFilters(
        this.fastify.db,
        this.config.table,
        where
      );
      const meta = buildPaginationMeta(totalItems, items.length, page, limit);

      let data = items;
      if (this.config.transformResponse) {
        data = data.map((item: TSelect) =>
          this.config.transformResponse?.(item, request)
        );
      }

      data = await this.runPostHandler(
        this.config.postFindMany,
        data,
        request,
        reply
      );

      // ensure all Date instances are ISO strings to satisfy Zod/response schema
      data = serializeDatesToIso(data);

      return reply.send({ data, meta });
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (this.isRelationError(error)) {
        throw ApiError.badRequest(
          `Invalid relation in 'with'. Available relations: ${
            this.availableRelations().join(", ") || "none"
          }.`
        );
      }
      throw handleDatabaseError(error, "findMany");
    }
  };
}

/**
 * Returns the distinct, non-null values of a single column so the frontend can
 * populate filter dropdowns / autocompletes dynamically for any resource.
 * Supports an optional `search` term (matches the column) and `limit`.
 */
export class DistinctValuesHandler<
  TSelect,
  TInsert,
  TPatch
> extends BaseCrudHandler<TSelect, TInsert, TPatch> {
  handle: RouteHandlerMethod = async (request, reply) => {
    try {
      const { field } = request.params as { field: string };
      const { search, limit } = request.query as {
        search?: string;
        limit?: number;
      };

      const column = this.cols[field];
      if (!column) {
        throw ApiError.badRequest(`Unknown field: ${field}`);
      }

      const where = combineConditions([
        this.tenantCondition(request),
        isNotNull(column),
        buildSearch(this.config.table, search, { fields: [field] }),
      ]);

      const rows = await this.fastify.db
        .selectDistinct({ value: column })
        .from(this.config.table)
        .where(where)
        .orderBy(asc(column))
        .limit(limit ?? 50);

      const data = serializeDatesToIso(
        rows
          .map((row: { value: unknown }) => row.value)
          .filter((value: unknown) => value !== null && value !== undefined)
      );

      return reply.send({ data });
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw handleDatabaseError(error, "distinctValues");
    }
  };
}

export class FindOneHandler<TSelect, TInsert, TPatch> extends BaseCrudHandler<
  TSelect,
  TInsert,
  TPatch
> {
  handle: RouteHandlerMethod = async (request, reply) => {
    try {
      await this.runPreHandler(this.config.preFindOne, request, reply);

      const { id } = request.params as IdParams;
      const { with: withParam } = (request.query || {}) as { with?: string };
      this.logOperation(request, "findOne", { id });

      const withGraph = buildWithFromParam(withParam, this.config.with);
      this.assertValidRelations(withGraph);
      const item = await this.config.queryApi.findFirst({
        where: combineConditions([
          eq(this.cols.id, id),
          this.tenantCondition(request),
        ]),
        with: withGraph,
      });

      if (!item) {
        throw ApiError.notFound(this.config.name[0], id);
      }

      let data = item;
      if (this.config.transformResponse) {
        data = this.config.transformResponse(data, request);
      }

      data = await this.runPostHandler(
        this.config.postFindOne,
        data,
        request,
        reply
      );

      // serialize Date -> ISO strings
      data = serializeDatesToIso(data);

      return reply.send({ data });
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (this.isRelationError(error)) {
        throw ApiError.badRequest(
          `Invalid relation in 'with'. Available relations: ${
            this.availableRelations().join(", ") || "none"
          }.`
        );
      }
      throw handleDatabaseError(error, "findOne");
    }
  };
}

export class CreateHandler<TSelect, TInsert, TPatch> extends BaseCrudHandler<
  TSelect,
  TInsert,
  TPatch
> {
  handle: RouteHandlerMethod = async (request, reply) => {
    try {
      await this.runPreHandler(this.config.preCreate, request, reply);

      let data =
        typeof request.body === "object" && request.body !== null
          ? { ...(request.body as CrudRequestBody) }
          : ({} as CrudRequestBody);

      data = normalizeIsoDates(data);

      // Force the tenant column to the caller's active organization (ignores any
      // client-supplied value) so rows can't be created in another tenant.
      data = this.applyTenantToData(data, request);

      // Add audit fields if the table supports them
      // Only add createdBy if not already provided in the request body
      if (request.user && this.cols.createdBy && !data.createdBy) {
        const user = request.user as UserContext;
        data.createdBy = user.userId || user.id;
      }
      // Also set updatedBy on creation if the table has it
      if (request.user && this.cols.updatedBy && !data.updatedBy) {
        const user = request.user as UserContext;
        data.updatedBy = user.userId || user.id;
      }

      if (this.config.transformRequest) {
        data = this.config.transformRequest(data, request);
      }

      this.logOperation(request, "create", {
        hasData: !!Object.keys(data).length,
      });

      // Service integration: use service if configured, otherwise direct DB
      let item;
      if (this.config.service) {
        const context = this.buildServiceContext(request);
        const created = await this.config.service.create(data, context);

        // Re-fetch with relations if needed
        if (this.config.with) {
          item = await this.config.queryApi.findFirst({
            where: eq(this.cols.id, created.id),
            with: this.config.with,
          });
        } else {
          item = created;
        }
      } else {
        const [created] = await this.fastify.db
          .insert(this.config.table)
          .values(data)
          .returning();

        item = await this.config.queryApi.findFirst({
          where: eq(this.cols.id, created.id),
          with: this.config.with,
        });
      }

      let resp = item;
      if (this.config.transformResponse) {
        resp = this.config.transformResponse(item, request);
      }

      resp = await this.runPostHandler(
        this.config.postCreate,
        resp,
        request,
        reply
      );

      // serialize Date -> ISO strings before sending
      resp = serializeDatesToIso(resp);

      return reply.code(201).send({ data: resp });
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw handleDatabaseError(error, "create");
    }
  };
}

export class UpdateHandler<TSelect, TInsert, TPatch> extends BaseCrudHandler<
  TSelect,
  TInsert,
  TPatch
> {
  handle: RouteHandlerMethod = async (request, reply) => {
    try {
      await this.runPreHandler(this.config.preUpdate, request, reply);

      const { id } = request.params as IdParams;
      let data =
        typeof request.body === "object" && request.body !== null
          ? { ...(request.body as CrudRequestBody) }
          : ({} as CrudRequestBody);

      data = normalizeIsoDates(data);

      // Keep the row in the caller's tenant (also prevents re-parenting it to
      // another org via the body) and scope every read/write below by tenant.
      data = this.applyTenantToData(data, request);
      const tenantWhere = this.tenantCondition(request);

      // Add audit fields if the table supports them
      if (this.cols.updatedAt) {
        data.updatedAt = new Date();
      }
      if (request.user && this.cols.updatedBy) {
        const user = request.user as UserContext;
        data.updatedBy = user.userId || user.id;
      }

      if (this.config.transformRequest) {
        data = this.config.transformRequest(data, request);
      }

      this.logOperation(request, "update", {
        id,
        hasData: !!Object.keys(data).length,
      });

      // Service integration: use service if configured, otherwise direct DB
      let item;
      if (this.config.service) {
        const context = this.buildServiceContext(request);
        const updated = await this.config.service.update(id, data, context);

        // Re-fetch with relations if needed
        if (this.config.with) {
          item = await this.config.queryApi.findFirst({
            where: eq(this.cols.id, updated.id),
            with: this.config.with,
          });
        } else {
          item = updated;
        }
      } else {
        // Check if exists (within tenant — a cross-tenant id reads as not found)
        const existing = await this.config.queryApi.findFirst({
          where: combineConditions([eq(this.cols.id, id), tenantWhere]),
        });

        if (!existing) {
          throw ApiError.notFound(this.config.name[0], id);
        }

        await this.fastify.db
          .update(this.config.table)
          .set(data)
          .where(combineConditions([eq(this.cols.id, id), tenantWhere]));

        item = await this.config.queryApi.findFirst({
          where: combineConditions([eq(this.cols.id, id), tenantWhere]),
          with: this.config.with,
        });
      }

      let resp = item;
      if (this.config.transformResponse) {
        resp = this.config.transformResponse(item, request);
      }

      resp = await this.runPostHandler(
        this.config.postUpdate,
        resp,
        request,
        reply
      );

      // serialize Date -> ISO strings
      resp = serializeDatesToIso(resp);

      return reply.send({ data: resp });
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw handleDatabaseError(error, "update");
    }
  };
}

export class DeleteHandler<TSelect, TInsert, TPatch> extends BaseCrudHandler<
  TSelect,
  TInsert,
  TPatch
> {
  handle: RouteHandlerMethod = async (request, reply) => {
    try {
      await this.runPreHandler(this.config.preDelete, request, reply);

      const { id } = request.params as IdParams;
      this.logOperation(request, "delete", {
        id,
        softDelete: this.config.softDelete,
      });

      // Service integration: use service if configured, otherwise direct DB
      if (this.config.service) {
        const context = this.buildServiceContext(request);
        await this.config.service.delete(id, context);
      } else {
        const tenantWhere = this.tenantCondition(request);
        const existing = await this.config.queryApi.findFirst({
          where: combineConditions([eq(this.cols.id, id), tenantWhere]),
        });

        if (!existing) {
          throw ApiError.notFound(this.config.name[0], id);
        }

        if (this.config.softDelete && this.cols.deletedAt) {
          await this.fastify.db
            .update(this.config.table)
            .set({ deletedAt: new Date() })
            .where(combineConditions([eq(this.cols.id, id), tenantWhere]));
        } else {
          await this.fastify.db
            .delete(this.config.table)
            .where(combineConditions([eq(this.cols.id, id), tenantWhere]));
        }
      }

      await this.runPostHandler(this.config.postDelete, null, request, reply);

      return reply.code(204).send(null);
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw handleDatabaseError(error, "delete");
    }
  };
}
