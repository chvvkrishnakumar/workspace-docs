/**
 * Resolves how to JOIN a resource to its relations, so the CRUD engine can
 * filter the parent BY a relation (e.g. "users who have an active session")
 * using an EXISTS subquery — without hardcoding any join keys per resource.
 *
 * The schema in this project declares no table-level foreign keys, so the only
 * place the join lives is the Drizzle `relations()` definitions:
 *   - a `one(child, { fields:[parent.x], references:[child.y] })` carries the
 *     keys directly on the parent side;
 *   - a `many(child)` carries nothing on the parent side — the keys live on the
 *     child's reverse `one(parent, { fields:[child.y], references:[parent.x] })`.
 *
 * Both cases reduce to a single correlated condition `child.fk = parent.pk`.
 */
import type { AnyColumn } from "drizzle-orm";
import type { RelationFilterMap, RelationFilterTarget } from "./query-builder";

interface RichRelationDef {
  field: string;
  type: "one" | "many";
  referencedTable: any;
  fields?: AnyColumn[];
  references?: AnyColumn[];
}

/** A Drizzle `relations(table, fn)` object exposes `.table` + a `.config` fn. */
function isRelations(value: any): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    typeof value.config === "function" &&
    "table" in value
  );
}

/**
 * Calls a Drizzle relations config with mock helpers to read each relation's
 * target table and (for `one`) its join columns. Mirrors the approach used by
 * the swagger relation extractor, kept local so this module is self-contained.
 */
function extractRichDefs(relations: any): RichRelationDef[] {
  if (!relations || typeof relations.config !== "function") return [];
  let config: Record<string, any>;
  try {
    // Drizzle calls `.withFieldName(key)` on each relation while building the
    // config, so the mock relation objects must expose it (returning a copy).
    const make = (brand: "one" | "many") => (table: any, cfg: any = {}) => {
      const rel: any = { ...cfg, _brand: brand, referencedTable: table };
      rel.withFieldName = (name: string) => ({ ...rel, fieldName: name });
      return rel;
    };
    config = relations.config({ one: make("one"), many: make("many") });
  } catch {
    return [];
  }

  const out: RichRelationDef[] = [];
  for (const [field, def] of Object.entries(config) as [string, any][]) {
    if (def && typeof def === "object" && "referencedTable" in def) {
      out.push({
        field,
        type: def._brand === "many" ? "many" : "one",
        referencedTable: def.referencedTable,
        fields: def.fields,
        references: def.references,
      });
    }
  }
  return out;
}

/** Finds the child's reverse `one(parent)` relation to recover the join keys. */
function findReverseOne(
  allRelations: any[],
  childTable: any,
  parentTable: any
): RichRelationDef | undefined {
  for (const rel of allRelations) {
    if (rel.table !== childTable) continue;
    for (const def of extractRichDefs(rel)) {
      if (
        def.type === "one" &&
        def.referencedTable === parentTable &&
        def.fields?.length &&
        def.references?.length
      ) {
        return def;
      }
    }
  }
  return undefined;
}

/**
 * Builds the relation-filter map for a resource: relation name → the child
 * table and the correlated column pair to join on. Relations whose join can't
 * be resolved are simply omitted (a filter on them then 400s as an unknown
 * field, same as any other), so this never throws.
 *
 * @param parentTable    the resource's own table
 * @param parentRelations the resource's Drizzle relations object
 * @param relationSchema  the full relations map (the object passed to drizzle()),
 *                        needed to resolve `many` joins via the child's reverse one()
 */
export function resolveRelationFilters(
  parentTable: any,
  parentRelations: any,
  relationSchema: Record<string, any> | undefined
): RelationFilterMap {
  const map: RelationFilterMap = new Map();
  if (!parentRelations) return map;

  const parentDefs = extractRichDefs(parentRelations);
  if (parentDefs.length === 0) return map;

  // Every relations object we can use for reverse lookups.
  const allRelations: any[] = [];
  if (relationSchema) {
    for (const value of Object.values(relationSchema)) {
      if (isRelations(value)) allRelations.push(value);
    }
  }
  if (isRelations(parentRelations) && !allRelations.includes(parentRelations)) {
    allRelations.push(parentRelations);
  }

  for (const def of parentDefs) {
    const child = def.referencedTable;
    let parentColumn: AnyColumn | undefined;
    let childColumn: AnyColumn | undefined;

    if (def.type === "one" && def.fields?.length && def.references?.length) {
      // one(child, { fields:[parent.x], references:[child.y] })
      parentColumn = def.fields[0];
      childColumn = def.references[0];
    } else {
      // many(child): recover keys from the child's reverse one(parent).
      const reverse = findReverseOne(allRelations, child, parentTable);
      if (reverse) {
        childColumn = reverse.fields?.[0]; // column on the child
        parentColumn = reverse.references?.[0]; // column on the parent
      }
    }

    if (parentColumn && childColumn) {
      const target: RelationFilterTarget = {
        table: child,
        parentColumn,
        childColumn,
      };
      map.set(def.field, target);
    }
  }

  return map;
}
