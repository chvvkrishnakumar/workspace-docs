import {
  and,
  asc,
  between,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  notInArray,
  or,
  sql,
  exists,
  notExists,
  type AnyColumn,
  type SQL,
  type Table,
} from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { ApiError } from "../../errors/api-error";

// Connection-less builder for composing correlated subqueries (EXISTS).
const qb = new QueryBuilder();

/* ───────────────────────── Column allow-listing ─────────────────────────
 * Filter/sort keys come straight from the client. Indexing `table[key]` with
 * an unknown column yields `undefined`, which makes Drizzle throw a cryptic
 * 500. We instead resolve every client-supplied field through a validated
 * allow-list and throw a clean 400. The allow-list defaults to every real
 * column on the table (fully dynamic), but a resource can narrow it via
 * `filterableFields` / `sortableFields` for a stricter, explicit surface.
 * ------------------------------------------------------------------------- */

/** Real columns of a table, keyed by property name. */
function columnsOf(table: Table): Record<string, AnyColumn> {
  return getTableColumns(table) as Record<string, AnyColumn>;
}

/** Property names of every real column on a table. */
export function getColumnNames(table: Table): string[] {
  return Object.keys(columnsOf(table));
}

/**
 * Resolves the set of column names a request is allowed to touch.
 * - no `allow` list  → every real column (dynamic default)
 * - an `allow` list  → only those entries that are real columns
 */
export function resolveAllowedColumns(
  table: Table,
  allow?: string[]
): Set<string> {
  const real = new Set(getColumnNames(table));
  if (!allow || allow.length === 0) return real;
  return new Set(allow.filter((name) => real.has(name)));
}

/**
 * Returns the Drizzle column for `key`, or throws a 400 when the field is not
 * in the allow-list / not a real column. This is the single choke point that
 * keeps untrusted field names from ever reaching the query engine.
 */
function requireColumn(
  table: Table,
  key: string,
  allowed: Set<string>
): AnyColumn {
  const column = allowed.has(key) ? columnsOf(table)[key] : undefined;
  if (!column) {
    throw ApiError.badRequest(
      `Unknown or non-allowed field '${key}'. Allowed fields: ${
        [...allowed].sort().join(", ") || "none"
      }.`
    );
  }
  return column;
}

/* ──────────────────────── Filtering BY a relation ────────────────────────
 * A filter key may name a declared relation instead of a column. It compiles
 * to a correlated EXISTS subquery so the PARENT row set is narrowed (it does
 * not load any child rows). Quantifiers over the related set:
 *   { sessions: { ...cond } }            → ANY child matches   (default)
 *   { sessions: { "$every": { ...cond } } } → has children AND all match
 *   { sessions: { "$none":  { ...cond } } } → no child matches
 * Join keys are resolved generically — see relation-resolver.ts.
 * ------------------------------------------------------------------------- */

/** The child table + correlated column pair to EXISTS-join a relation on. */
export interface RelationFilterTarget {
  table: Table;
  parentColumn: AnyColumn;
  childColumn: AnyColumn;
}

/** relation name → its join target, for the resource being queried. */
export type RelationFilterMap = Map<string, RelationFilterTarget>;

/**
 * A correlated subquery `SELECT 1 FROM child WHERE child.fk = parent.pk [AND …]`.
 * Built with a standalone QueryBuilder so it compiles independently — the
 * relational query builder rewrites bare columns in its top-level WHERE to the
 * root alias, which would corrupt the child columns if we inlined raw SQL.
 */
function relationSubquery(target: RelationFilterTarget, extra?: SQL) {
  const join = eq(target.childColumn, target.parentColumn);
  const where = extra ? and(join, extra) : join;
  return qb.select({ x: sql`1` }).from(target.table).where(where);
}

function buildRelationFilter(
  target: RelationFilterTarget,
  value: any
): SQL | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw ApiError.badRequest(
      "A relation filter must be an object of conditions."
    );
  }

  let quantifier: "any" | "every" | "none" = "any";
  let inner: Record<string, any> = value;
  if (value.$none !== undefined) {
    quantifier = "none";
    inner = value.$none;
  } else if (value.$every !== undefined) {
    quantifier = "every";
    inner = value.$every;
  }

  // Conditions inside one relation block apply to the SAME child row, validated
  // against the child table's own allow-list.
  const childWhere = buildWhere(
    target.table,
    inner,
    resolveAllowedColumns(target.table)
  );

  if (quantifier === "none") {
    return notExists(relationSubquery(target, childWhere));
  }
  if (quantifier === "any") {
    return exists(relationSubquery(target, childWhere));
  }

  // every: at least one related row, and none that violates the condition.
  // An empty condition makes "every" meaningless → treat as "has any child".
  const hasChild = exists(relationSubquery(target));
  if (!childWhere) {
    return hasChild;
  }
  const noViolation = notExists(relationSubquery(target, not(childWhere)));
  return and(hasChild, noViolation);
}

/**
 * Coerces a raw filter value to what a column's driver expects. Timestamp
 * columns need a `Date` (Drizzle calls `.toISOString()`), but filters arrive as
 * ISO strings — so we convert. Other types pass through untouched.
 */
function coerceForColumn(column: AnyColumn, value: any): any {
  if (value === null || value === undefined) return value;
  if ((column as { dataType?: string }).dataType === "date") {
    if (value instanceof Date) return value;
    if (typeof value === "string" || typeof value === "number") {
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) return date;
    }
  }
  return value;
}

/**
 * Builds a WHERE clause from filter object supporting various operators
 *
 * Supported operators:
 * - Logical: $and, $or, $not
 * - Comparison: $eq, $ne, $gt, $gte, $lt, $lte, $between
 * - String: $contains, $startsWith, $endsWith
 * - Array: $in, $nin
 * - Null: $null (true/false), $notNull (true)
 *
 * Examples:
 * - { name: "John" } => name = 'John'
 * - { age: { $gte: 18 } } => age >= 18
 * - { age: { $between: [18, 65] } } => age BETWEEN 18 AND 65
 * - { name: { $contains: "john" } } => name ILIKE '%john%'
 * - { status: { $in: ["active", "pending"] } } => status IN ('active', 'pending')
 * - { $and: [{ age: { $gte: 18 } }, { age: { $lt: 65 } }] } => age >= 18 AND age < 65
 * - { $or: [{ status: "active" }, { priority: "high" }] } => status = 'active' OR priority = 'high'
 * - { deletedAt: { $null: true } } => deletedAt IS NULL
 *
 * @param table - The Drizzle table reference
 * @param filters - Object with filter conditions
 * @returns WHERE clause or undefined if no conditions
 */
export function buildWhere(
  table: Table,
  filters: Record<string, any>,
  allowed: Set<string> = resolveAllowedColumns(table),
  relations?: RelationFilterMap
): SQL | undefined {
  const conditions: SQL[] = [];

  // Handle $and operator at root level
  if (filters.$and) {
    // If $and is an array, process each condition
    if (Array.isArray(filters.$and)) {
      const andConditions = filters.$and
        .map((filter) => buildWhere(table, filter, allowed, relations))
        .filter(Boolean) as SQL[];
      if (andConditions.length > 0) {
        return andConditions.length === 1
          ? andConditions[0]
          : and(...andConditions);
      }
    } else {
      // If $and is an object, treat it as a single filter
      const andConditions = buildWhere(table, filters.$and, allowed, relations);
      if (andConditions) {
        return andConditions;
      }
    }
  }

  // Handle $or operator at root level
  if (filters.$or) {
    // If $or is an array, process each condition
    if (Array.isArray(filters.$or)) {
      const orConditions = filters.$or
        .map((filter) => buildWhere(table, filter, allowed, relations))
        .filter(Boolean) as SQL[];
      if (orConditions.length > 0) {
        return orConditions.length === 1
          ? orConditions[0]
          : or(...orConditions);
      }
    } else {
      // If $or is an object, treat it as a single filter
      const orConditions = buildWhere(table, filters.$or, allowed, relations);
      if (orConditions) {
        return orConditions;
      }
    }
  }

  // Handle $not operator at root level
  if (filters.$not) {
    const notCondition = buildWhere(table, filters.$not, allowed, relations);
    if (notCondition) {
      return not(notCondition);
    }
  }

  for (const key in filters) {
    // Skip operator keys
    if (key.startsWith("$")) {
      continue;
    }

    // A key may name a declared relation → compile to an EXISTS subquery that
    // narrows the parent set (checked before column validation).
    if (relations?.has(key)) {
      const relCondition = buildRelationFilter(relations.get(key)!, filters[key]);
      if (relCondition) {
        conditions.push(relCondition);
      }
      continue;
    }

    // Resolve + validate the column up front so an unknown field is a clean
    // 400 instead of a downstream 500, and so we touch each column once.
    const column = requireColumn(table, key, allowed);

    if (typeof filters[key] === "object" && filters[key] !== null) {
      // Handle null checks
      if (filters[key] === null || filters[key].$null === true) {
        conditions.push(isNull(column));
      } else if (
        filters[key].$null === false ||
        filters[key].$notNull === true
      ) {
        conditions.push(isNotNull(column));
      }
      // String operators
      else if (filters[key].$contains !== undefined) {
        const containsVal = filters[key].$contains;
        // If the filter value is an array, assume JSONB array containment (e.g., roles @> ['technician'])
        if (Array.isArray(containsVal)) {
          // Use PostgreSQL jsonb containment operator @>
          // Left side must be a jsonb column; right side must be jsonb array literal
          conditions.push(sql`${column} @> ${JSON.stringify(containsVal)}::jsonb`);
        } else if (typeof containsVal === "string") {
          // String contains -> ILIKE '%value%'
          conditions.push(ilike(column, `%${containsVal}%`));
        } else {
          // Fallback: try jsonb array containment for a single scalar by wrapping in array
          conditions.push(sql`${column} @> ${JSON.stringify([containsVal])}::jsonb`);
        }
      } else if (filters[key].$startsWith !== undefined) {
        conditions.push(ilike(column, `${filters[key].$startsWith}%`));
      } else if (filters[key].$endsWith !== undefined) {
        conditions.push(ilike(column, `%${filters[key].$endsWith}`));
      }
      // Comparison operators (values coerced to the column's driver type, e.g.
      // ISO strings → Date for timestamp columns)
      else if (filters[key].$eq !== undefined) {
        conditions.push(eq(column, coerceForColumn(column, filters[key].$eq)));
      } else if (filters[key].$ne !== undefined) {
        conditions.push(ne(column, coerceForColumn(column, filters[key].$ne)));
      } else if (filters[key].$gt !== undefined) {
        conditions.push(gt(column, coerceForColumn(column, filters[key].$gt)));
      } else if (filters[key].$gte !== undefined) {
        conditions.push(gte(column, coerceForColumn(column, filters[key].$gte)));
      } else if (filters[key].$lt !== undefined) {
        conditions.push(lt(column, coerceForColumn(column, filters[key].$lt)));
      } else if (filters[key].$lte !== undefined) {
        conditions.push(lte(column, coerceForColumn(column, filters[key].$lte)));
      } else if (
        filters[key].$between !== undefined &&
        Array.isArray(filters[key].$between) &&
        filters[key].$between.length === 2
      ) {
        conditions.push(
          between(
            column,
            coerceForColumn(column, filters[key].$between[0]),
            coerceForColumn(column, filters[key].$between[1])
          )
        );
      }
      // Array operators
      else if (
        filters[key].$in !== undefined &&
        Array.isArray(filters[key].$in)
      ) {
        conditions.push(
          inArray(
            column,
            filters[key].$in.map((v: any) => coerceForColumn(column, v))
          )
        );
      } else if (
        filters[key].$nin !== undefined &&
        Array.isArray(filters[key].$nin)
      ) {
        conditions.push(
          notInArray(
            column,
            filters[key].$nin.map((v: any) => coerceForColumn(column, v))
          )
        );
      }
      // Nested logical operators
      else if (filters[key].$and !== undefined) {
        const nestedAnd = buildWhere(table, { [key]: filters[key].$and }, allowed);
        if (nestedAnd) {
          conditions.push(nestedAnd);
        }
      } else if (filters[key].$or !== undefined) {
        const nestedOr = buildWhere(table, { [key]: filters[key].$or }, allowed);
        if (nestedOr) {
          conditions.push(nestedOr);
        }
      } else if (filters[key].$not !== undefined) {
        const nestedNot = buildWhere(table, { [key]: filters[key].$not }, allowed);
        if (nestedNot) {
          conditions.push(not(nestedNot));
        }
      }
    } else {
      // Direct equality comparison
      conditions.push(eq(column, coerceForColumn(column, filters[key])));
    }
  }

  if (conditions.length === 0) {
    return;
  }
  if (conditions.length === 1) {
    return conditions[0];
  }
  return and(...conditions);
}

/**
 * Configuration for dynamic full-text-ish search.
 * - fields: explicit list of columns to search. When omitted, every string
 *   (text/varchar) column on the table is searched automatically.
 */
export interface SearchConfig {
  fields?: string[];
}

/**
 * Returns the list of searchable string columns for a table.
 * Uses explicit config when provided, otherwise auto-detects every column
 * whose Drizzle `dataType` is `string` (text, varchar, char, ...).
 */
export function getSearchableFields(
  table: Table,
  searchConfig?: SearchConfig
): string[] {
  const columns = columnsOf(table);
  if (searchConfig?.fields?.length) {
    // Only keep configured fields that are real columns on the table.
    return searchConfig.fields.filter((field) => Boolean(columns[field]));
  }
  return Object.entries(columns)
    .filter(([, column]) => column?.dataType === "string")
    .map(([key]) => key);
}

/**
 * Builds a case-insensitive OR search clause across the table's string columns.
 * Nothing is hardcoded: the column set is derived from the table (or config),
 * so this works for any resource.
 *
 * @param table - The Drizzle table reference
 * @param search - The raw search term from the query string
 * @param searchConfig - Optional explicit field configuration
 * @returns A Drizzle condition or undefined when there is nothing to search
 */
export function buildSearch(
  table: Table,
  search: string | undefined,
  searchConfig?: SearchConfig
): SQL | undefined {
  const term = search?.trim();
  if (!term) {
    return;
  }

  const fields = getSearchableFields(table, searchConfig);
  if (fields.length === 0) {
    return;
  }

  const columns = columnsOf(table);
  const pattern = `%${term}%`;
  const conditions = fields.map((field) => ilike(columns[field], pattern));
  return conditions.length === 1 ? conditions[0] : or(...conditions);
}

/**
 * Combines multiple conditions with AND, ignoring undefined/null entries.
 * Returns undefined when nothing is left so Drizzle treats it as "no filter".
 */
export function combineConditions(
  conditions: Array<SQL | undefined>
): SQL | undefined {
  const active = conditions.filter(Boolean) as SQL[];
  if (active.length === 0) {
    return;
  }
  return active.length === 1 ? active[0] : and(...active);
}

/**
 * Parses sort syntax from string array or object array format
 * @param sortArray - Array like ["field", "-field2"] or [{field: "field", order: "asc"}]
 * @returns Standardized sort object array
 */
export function parseSort(
  sortArray: string[] | Array<{ field: string; order: "asc" | "desc" }>
): Array<{ field: string; order: "asc" | "desc" }> {
  // If it's already in the expected format, return it as is
  if (
    Array.isArray(sortArray) &&
    sortArray.length > 0 &&
    typeof sortArray[0] === "object" &&
    "field" in sortArray[0]
  ) {
    return sortArray as Array<{ field: string; order: "asc" | "desc" }>;
  }

  // Convert string array format to object array
  return (sortArray as string[]).map((item) => {
    if (item.startsWith("-")) {
      return { field: item.substring(1), order: "desc" as const };
    }
    return { field: item, order: "asc" as const };
  });
}

/**
 * Builds ORDER BY clause from parsed sort array
 * @param table - The Drizzle table reference
 * @param parsedSort - Array of sort objects with field and order
 * @returns Array of Drizzle orderBy expressions or undefined
 */
export function buildOrderBy(
  table: Table,
  parsedSort: Array<{ field: string; order: "asc" | "desc" }>,
  allowed: Set<string> = resolveAllowedColumns(table)
): SQL[] | undefined {
  if (!parsedSort || parsedSort.length === 0) {
    return;
  }

  const orderByExpressions = parsedSort.map(({ field, order }) => {
    // Validate the column against the allow-list (clean 400 on unknown field),
    // then apply asc()/desc() from the ORM.
    const column = requireColumn(table, field, allowed);
    return order === "asc" ? asc(column) : desc(column);
  });

  // Always return an array for consistency
  return orderByExpressions;
}

/**
 * Counts total records with optional filters applied
 * @param db - Database connection
 * @param table - The Drizzle table reference
 * @param where - Optional WHERE clause from buildWhere
 * @returns Promise resolving to total count
 */
export async function countWithFilters(
  db: any,
  table: any,
  where?: any
): Promise<number> {
  const [countResult] = await db
    .select({ value: count() })
    .from(table)
    .where(where);

  return countResult?.value || 0;
}

/**
 * Builds pagination metadata object
 * @param totalItems - Total number of items
 * @param currentItems - Number of items in current page
 * @param page - Current page number
 * @param limit - Items per page
 * @returns Pagination metadata
 */
export function buildPaginationMeta(
  totalItems: number,
  currentItems: number,
  page: number,
  limit: number
) {
  return {
    totalItems,
    itemCount: currentItems,
    itemsPerPage: limit,
    totalPages: Math.ceil(totalItems / limit),
    currentPage: page,
  };
}
