// src/lib/swagger/core/transformer.ts
/**
 * Core swagger transformation logic
 * Transforms OpenAPI specifications to use proper component references
 */

import { z, ZodSchema } from "zod";
import { SchemaProcessor } from "../processors/schema-processor";
import { schemaRegistry } from "../registry/schema-registry";
import type { ProcessingContext, SwaggerDocument } from "../types";

/**
 * Defensive sanitizer to ensure the JSON Schema shape is valid for AJV/Fastify.
 * - Ensures `required` is an array of strings.
 * - Recurses into nested schemas (properties, items, anyOf, oneOf, allOf, $defs, definitions).
 * - Adds minimal logging when a fix happens.
 */
function sanitizeJsonSchema(obj: any, path = "root"): void {
  if (!obj || typeof obj !== "object") return;

  // Normalize 'required'
  if (Object.prototype.hasOwnProperty.call(obj, "required")) {
    const r = obj.required;
    let fixed = false;

    if (!Array.isArray(r)) {
      if (r && typeof r === "object") {
        // e.g. { id: true } -> ['id']
        obj.required = Object.keys(r).filter((k) => typeof k === "string");
        fixed = true;
      } else if (typeof r === "string") {
        // e.g. "id,name" -> ['id','name']
        obj.required = r
          .split(",")
          .map((s: string) => s.trim())
          .filter(Boolean);
        fixed = true;
      } else {
        // anything else -> empty array (safe fallback)
        obj.required = [];
        fixed = true;
      }
    } else {
      // ensure array contains strings only
      const filtered = obj.required.filter((x: any) => typeof x === "string");
      if (filtered.length !== obj.required.length) {
        obj.required = filtered;
        fixed = true;
      }
    }

    if (fixed) {
      // lightweight logging so you can find problematic schemas later
      // use console.warn to surface during dev; remove or replace with logger if needed
      console.warn(
        `[swagger-transformer] fixed 'required' at ${path}:`,
        obj.required
      );
    }
  }

  // Recursively sanitize known nested places
  const keys = [
    "properties",
    "patternProperties",
    "additionalProperties",
    "items",
    "anyOf",
    "oneOf",
    "allOf",
    "not",
    "$defs",
    "definitions",
    "dependencies",
  ];

  for (const key of keys) {
    if (!obj[key]) continue;
    const val = obj[key];
    if (Array.isArray(val)) {
      val.forEach((el, i) => sanitizeJsonSchema(el, `${path}.${key}[${i}]`));
    } else if (typeof val === "object") {
      // if it's an object of propertyName -> schema, iterate values
      if (
        key === "properties" ||
        key === "patternProperties" ||
        key === "definitions" ||
        key === "$defs" ||
        key === "dependencies"
      ) {
        for (const [k, v] of Object.entries(val)) {
          sanitizeJsonSchema(v, `${path}.${key}.${k}`);
        }
      } else {
        sanitizeJsonSchema(val, `${path}.${key}`);
      }
    }
  }

  // Also traverse other object keys generically (catches unexpected nested schemas)
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === "object") {
      // avoid infinite recursion into refs (strings) or circular structures - only objects
      if (k === "properties" || keys.includes(k)) continue; // already handled
      if (Array.isArray(v)) {
        v.forEach((el, i) => sanitizeJsonSchema(el, `${path}.${k}[${i}]`));
      } else {
        sanitizeJsonSchema(v, `${path}.${k}`);
      }
    }
  }
}

export class SwaggerTransformer {
  /**
   * Transform a swagger document to use proper component references
   */
  transform(swagger: SwaggerDocument): SwaggerDocument {
    // Ensure components structure exists
    this.ensureComponentStructure(swagger);

    // Add schemas from registry
    this.addRegistrySchemas(swagger);

    // Create processing context
    const context = this.createProcessingContext(swagger);

    // Create schema processor
    const processor = new SchemaProcessor(context);

    // Process component schemas
    this.processComponentSchemas(swagger, processor);

    // Process all paths
    this.processAllPaths(swagger, processor);

    return swagger;
  }

  /**
   * Ensure swagger has proper component structure
   */
  private ensureComponentStructure(swagger: SwaggerDocument): void {
    swagger.components = swagger.components || {};
    swagger.components.schemas = swagger.components.schemas || {};
  }

  /**
   * Add all registered schemas to swagger components
   */
  private addRegistrySchemas(swagger: SwaggerDocument): void {
    const registrySchemas = schemaRegistry.getAllSchemas();

    // `z.toJSONSchema` is only available on Zod v4+. Resolve it safely so the
    // codebase type-checks on Zod 3 and simply skips conversion when absent.
    const toJSONSchema = (
      z as unknown as { toJSONSchema?: (schema: unknown) => unknown }
    ).toJSONSchema;

    for (const [name, zodSchema] of Object.entries(registrySchemas)) {
      try {
        if (typeof toJSONSchema !== "function") {
          continue;
        }
        // Convert Zod schema to JSON schema using Zod v4 API
        const jsonSchema = toJSONSchema(zodSchema as ZodSchema) as any;

        if (jsonSchema && typeof jsonSchema === "object") {
          // Unwrap common wrapper shapes used by conversion tools
          const unwrapped =
            (jsonSchema.definitions && jsonSchema.definitions[name]) ||
            (jsonSchema.$defs &&
              (jsonSchema.$defs[name] || Object.values(jsonSchema.$defs)[0])) ||
            jsonSchema;

          if (unwrapped && typeof unwrapped === "object") {
            // Add a title if missing (improves swagger UI)
            if (!unwrapped.title) {
              unwrapped.title = name;
            }

            // Sanitize schema to ensure AJV friendly shape
            sanitizeJsonSchema(unwrapped, `components.schemas.${name}`);

            swagger.components!.schemas![name] = unwrapped;
          }
        }
      } catch (_error) {
        // Skip this schema if conversion fails — keep behaviour consistent with previous implementation
      }
    }
  }

  /**
   * Create processing context from swagger document
   */
  private createProcessingContext(swagger: SwaggerDocument): ProcessingContext {
    // Get all available entities
    const availableEntities = new Set(Object.keys(swagger.components.schemas));

    // Combine all relation maps from registry
    const relationMaps = schemaRegistry.getAllRelationMaps();
    const combinedRelationMap: Record<string, string> = {};

    for (const relationMap of Object.values(relationMaps)) {
      Object.assign(combinedRelationMap, relationMap);
    }

    return {
      availableEntities,
      relationMap: combinedRelationMap,
      componentSchemas: swagger.components.schemas,
    };
  }

  /**
   * Process component schemas to replace nested relations
   */
  private processComponentSchemas(
    swagger: SwaggerDocument,
    processor: SchemaProcessor
  ): void {
    const schemas = swagger.components.schemas;

    for (const [schemaName, schema] of Object.entries(schemas)) {
      // Process schema from processor (may transform/replace nested bits)
      const processed = processor.processSchema(schema);

      // Sanitize processed schema (processor may have introduced bad shapes)
      sanitizeJsonSchema(
        processed,
        `components.schemas.${schemaName}.processed`
      );

      schemas[schemaName] = processed;
    }
  }

  /**
   * Process all API paths to replace inline schemas
   */
  private processAllPaths(
    swagger: SwaggerDocument,
    processor: SchemaProcessor
  ): void {
    if (!swagger.paths) {
      return;
    }

    for (const [pathKey, pathItem] of Object.entries(swagger.paths)) {
      for (const operation of Object.values(pathItem as any)) {
        if (typeof operation !== "object" || !operation) {
          continue;
        }

        this.processOperation(operation, processor, pathKey);
      }
    }
  }

  /**
   * Process a single operation (GET, POST, etc.)
   */
  private processOperation(
    operation: any,
    processor: SchemaProcessor,
    pathKey = "<unknown>"
  ): void {
    // Process request body
    if (operation.requestBody?.content?.["application/json"]?.schema) {
      const processed = processor.processSchema(
        operation.requestBody.content["application/json"].schema
      );
      sanitizeJsonSchema(processed, `paths.${pathKey}.requestBody`);
      operation.requestBody.content["application/json"].schema = processed;
    }

    // Process responses
    if (operation.responses) {
      this.processResponses(operation.responses, processor, pathKey);
    }
  }

  /**
   * Process operation responses
   */
  private processResponses(
    responses: Record<string, any>,
    processor: SchemaProcessor,
    pathKey = "<unknown>"
  ): void {
    for (const [status, response] of Object.entries(responses)) {
      if (!response || typeof response !== "object") {
        continue;
      }

      if (response.content?.["application/json"]?.schema) {
        const processed = processor.processResponseSchema(
          response.content["application/json"].schema
        );
        sanitizeJsonSchema(processed, `paths.${pathKey}.responses.${status}`);
        response.content["application/json"].schema = processed;
      }
    }
  }
}
