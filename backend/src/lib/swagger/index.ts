/**
 * Swagger transformation module
 *
 * Provides functionality to transform OpenAPI/Swagger specifications
 * to use proper component references instead of inline schemas.
 *
 * Features:
 * - Automatic conversion of inline schemas to component references
 * - Relation detection based on database schema definitions
 * - Support for nullable relations and array types
 * - Clean separation of concerns with dedicated processors
 */

import FastifySwagger from "@fastify/swagger";
import FastifySwaggerUI from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import { jsonSchemaTransform as originalTransform } from "fastify-type-provider-zod";
import { SwaggerTransformer } from "./core/transformer";
import type { SwaggerDocument } from "./types";

// Create singleton transformer instance
const transformer = new SwaggerTransformer();

// Create a safe wrapper around jsonSchemaTransform
const safeJsonSchemaTransform = (obj: any) => {
  try {
    return originalTransform(obj);
  } catch (_error) {
    // Return a safe fallback for failed schemas
    if (obj?.schema) {
      return {
        ...obj,
        schema: {
          type: "object",
          description: "Schema transformation failed",
        },
      };
    }
    return obj;
  }
};

/**
 * Transform a swagger specification to use component references
 *
 * @param swaggerObject - The OpenAPI/Swagger document to transform
 * @returns The transformed swagger document
 *
 * @example
 * ```typescript
 * const transformedSwagger = transformSwaggerSpec(originalSwagger);
 * ```
 */
export function transformSwaggerSpec(
  swaggerObject: SwaggerDocument
): SwaggerDocument {
  return transformer.transform(swaggerObject);
}

/**
 * Configure and register Swagger/OpenAPI documentation
 */
export function transformAndFixSpecification(swaggerObject: any): any {
  // First apply the existing transformation
  const transformed = transformSwaggerSpec(swaggerObject);

  const fixNullableTypes = (schema: any): any => {
    if (!schema || typeof schema !== "object") {
      return schema;
    }
    const isNullLike = (s: any) =>
      s === null ||
      (typeof s === "object" &&
        ((s.type && s.type === "null") ||
          (Array.isArray(s.type) && s.type.includes("null")) ||
          (Array.isArray(s.enum) && s.enum.length === 1 && s.enum[0] === null)));
    const unwrapNullUnion = (arr: any[]) => {
      if (!Array.isArray(arr) || arr.length !== 2) return null;
      const [a, b] = arr;
      const aIsNull = isNullLike(a);
      const bIsNull = isNullLike(b);
      if (!(aIsNull || bIsNull)) return null;
      const nonNull = aIsNull ? b : a;
      const base = typeof nonNull === "object" ? { ...nonNull } : {};
      delete (base as any).anyOf;
      delete (base as any).oneOf;
      if (Array.isArray(base.type) && base.type.includes("null")) {
        base.type = base.type.find((t: any) => t !== "null");
      }
      (base as any).nullable = true;
      return base;
    };

    if (Array.isArray(schema.anyOf)) {
      const un = unwrapNullUnion(schema.anyOf);
      if (un) return fixNullableTypes(un);
    }
    if (Array.isArray(schema.oneOf)) {
      const un = unwrapNullUnion(schema.oneOf);
      if (un) return fixNullableTypes(un);
    }
    if (Array.isArray(schema.type) && schema.type.includes("null")) {
      const nonNullType = schema.type.find((t: any) => t !== "null");
      const fixed = { ...schema, type: nonNullType, nullable: true };
      return fixNullableTypes(fixed);
    }
    const result: any = { ...schema };
    if (result.properties && typeof result.properties === "object") {
      const newProps: Record<string, any> = {};
      for (const [key, value] of Object.entries(result.properties)) {
        newProps[key] = fixNullableTypes(value);
      }
      result.properties = newProps;
    }
    if (result.items) {
      result.items = fixNullableTypes(result.items);
    }
    if (result.additionalProperties && typeof result.additionalProperties === "object") {
      result.additionalProperties = fixNullableTypes(result.additionalProperties);
    }
    if (result.allOf) {
      result.allOf = result.allOf.map(fixNullableTypes);
    }
    if (result.oneOf) {
      const un = unwrapNullUnion(result.oneOf);
      result.oneOf = un ? undefined : result.oneOf.map(fixNullableTypes);
    }
    if (result.anyOf) {
      const un = unwrapNullUnion(result.anyOf);
      result.anyOf = un ? undefined : result.anyOf.map(fixNullableTypes);
    }
    return result;
  };

  // Fix all schemas in components
  if (transformed.components?.schemas) {
    for (const [schemaName, schema] of Object.entries(
      transformed.components.schemas
    )) {
      transformed.components.schemas[schemaName] = fixNullableTypes(schema);
    }
  }
  // Helper to add a component and return a $ref
  const ensureComponents = () => {
    transformed.components = transformed.components || ({} as any);
    transformed.components.schemas = transformed.components.schemas || ({} as any);
  };
  const toPascal = (str: string) =>
    str
      .replace(/[^a-zA-Z0-9]+/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join("");
  const registry = new Map<string, string>();
  const addComponent = (baseName: string, schema: any) => {
    ensureComponents();
    const serialized = JSON.stringify(schema);
    if (registry.has(serialized)) {
      return { $ref: `#/components/schemas/${registry.get(serialized)}` };
    }
    let name = toPascal(baseName);
    let unique = name;
    let i = 1;
    while (transformed.components.schemas[unique]) {
      unique = `${name}${i++}`;
    }
    transformed.components.schemas[unique] = schema;
    registry.set(serialized, unique);
    return { $ref: `#/components/schemas/${unique}` };
  };
  const isObjectSchema = (s: any) => s && typeof s === "object" && s.type === "object" && s.properties;
  const isArraySchema = (s: any) => s && typeof s === "object" && s.type === "array" && s.items;

  // Refify schema and return a $ref for complex types
  const refify = (schema: any, baseName: string): any => {
    if (!schema || typeof schema !== "object") return schema;
    if (schema.$ref) return schema;

    // If composite schema, lift to component
    if (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf) || Array.isArray(schema.allOf)) {
      return addComponent(baseName, schema);
    }

    if (isArraySchema(schema)) {
      const itemsRef = refify(schema.items, `${baseName}Item`);
      const arraySchema = { type: "array", items: (itemsRef as any).$ref ? itemsRef : addComponent(`${baseName}Item`, itemsRef) };
      // Always lift arrays themselves to components so properties are pure $ref
      return addComponent(`${baseName}Array`, arraySchema);
    }

    if (isObjectSchema(schema)) {
      const props: Record<string, any> = {};
      for (const [k, v] of Object.entries(schema.properties)) {
        props[k] = refify(v as any, `${baseName}${toPascal(String(k))}`);
      }
      const obj = { ...schema, properties: props };
      return addComponent(baseName, obj);
    }

    // For primitive or non-object/array schemas, also lift to components to satisfy strict validators
    if (schema.type || schema.enum || schema.format) {
      return addComponent(baseName, schema);
    }

    return schema;
  };

  // Refify nested properties within an existing component schema without replacing the root
  const refifyNested = (schema: any, baseName: string): any => {
    if (!schema || typeof schema !== "object") return schema;
    if (schema.$ref) return schema;

    if (isArraySchema(schema)) {
      return { ...schema, items: refify(schema.items, `${baseName}Item`) };
    }

    if (isObjectSchema(schema)) {
      const props: Record<string, any> = {};
      for (const [k, v] of Object.entries(schema.properties)) {
        props[k] = refify(v as any, `${baseName}${toPascal(String(k))}`);
      }
      return { ...schema, properties: props };
    }

    return schema;
  };

  // expose helpers (optional) for other modules if needed
  (globalThis as any).__swaggerHelpers = { refify, refifyNested };

  // Refify all component schemas' nested parts to ensure properties/items use $ref where possible
  if (transformed.components?.schemas) {
    for (const [name, schema] of Object.entries(transformed.components.schemas)) {
      transformed.components.schemas[name] = refifyNested(
        fixNullableTypes(schema),
        String(name)
      );
    }
  }

  // Fix all paths and refify inline schemas into components
  if (transformed.paths) {
    for (const [path, pathObj] of Object.entries(transformed.paths)) {
      const result: any = { ...pathObj };
      for (const method of ["get", "post", "put", "patch", "delete"]) {
        if (!result[method]) continue;
        const op = result[method];
        if (op.responses) {
          for (const [status, response] of Object.entries(op.responses)) {
            if ((response as any)?.content) {
              for (const [contentType, content] of Object.entries(
                (response as any).content
              )) {
                if ((content as any).schema) {
                  const fixed = fixNullableTypes((content as any).schema);
                  (content as any).schema = refify(
                    fixed,
                    `${method}${status}${path}`
                  );
                }
              }
            }
          }
        }
        if (op.requestBody?.content) {
          for (const [contentType, content] of Object.entries(op.requestBody.content)) {
            if ((content as any).schema) {
              const fixed = fixNullableTypes((content as any).schema);
              (content as any).schema = refify(
                fixed,
                `${method}Request${path}`
              );
            }
          }
        }
        if (op.parameters) {
          op.parameters = op.parameters.map((param: any, idx: number) => {
            if (param.schema) {
              param.schema = refify(
                fixNullableTypes(param.schema),
                `${method}Param${idx}${path}`
              );
            }
            return param;
          });
        }
      }
      transformed.paths[path] = result;
    }
  }

  // Final pass: ensure all component schemas (including ones added during path processing) have nested refs
 if (transformed.components?.schemas) {
   for (const [name, schema] of Object.entries(transformed.components.schemas)) {
     transformed.components.schemas[name] = refifyNested(
       fixNullableTypes(schema),
       String(name)
     );
   }
 }

 return transformed;
}

export async function registerSwagger(app: FastifyInstance): Promise<void> {
  // Register Swagger plugin
  await app.register(FastifySwagger, {
    openapi: {
      info: {
        title: "API Documentation",
        description: "API documentation for the backend",
        version: "1.0.0",
      },
      tags: [
        { name: "Authentication", description: "User authentication and session management (Better Auth)" },
        { name: "Organizations", description: "Multi-tenant organizations, memberships & invitations (Better Auth organization plugin). State-changing calls require an Origin header matching a trusted origin." },
        { name: "Files", description: "Object storage (MinIO/S3): presigned upload/download URLs with org-scoped keys." },
        { name: "Documents", description: "Rich-text documents, text imports, and workspace sharing." },
        { name: "Users", description: "User management endpoints" },
      ],
      components: {
        securitySchemes: {
          // Manual testing: paste the `token` from /api/auth/sign-in/email here
          // via the Authorize button. (The browser frontend uses the Better Auth
          // session cookie automatically — that cookie is signed + HttpOnly and
          // can't be pasted by hand, so it isn't documented as a scheme.)
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            description:
              "Bearer token auth. Use the `token` returned by /api/auth/sign-in/email or /api/auth/sign-up/email.",
          },
        },
      },
      security: [{ bearerAuth: [] }],
    },
    transform: safeJsonSchemaTransform,
  });

  // Register Swagger UI
  await app.register(FastifySwaggerUI, {
    routePrefix: "/documentation",
    uiConfig: {
      docExpansion: "list",
      deepLinking: true,
    },
    transformSpecification: (
      swaggerObject: any,
      _request: any,
      _reply: any
    ) => {
      try {
        const transformed = transformAndFixSpecification(swaggerObject);
        
        // Add Better Auth routes manually to Swagger
        transformed.paths = transformed.paths || {};
        
        // Authentication endpoints
        transformed.paths["/api/auth/sign-up/email"] = {
          post: {
            tags: ["Authentication"],
            summary: "Sign up with email and password",
            description: "Create a new user account",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["email", "password", "name"],
                    properties: {
                      email: { type: "string", format: "email" },
                      password: { type: "string", minLength: 8 },
                      name: { type: "string" },
                      image: { type: "string", nullable: true },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "User created successfully",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        user: {
                          type: "object",
                          properties: {
                            id: { type: "string" },
                            email: { type: "string" },
                            name: { type: "string" },
                            emailVerified: { type: "boolean" },
                          },
                        },
                        token: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/sign-in/email"] = {
          post: {
            tags: ["Authentication"],
            summary: "Sign in with email and password",
            description: "Authenticate and create a session",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["email", "password"],
                    properties: {
                      email: { type: "string", format: "email" },
                      password: { type: "string" },
                      rememberMe: { type: "boolean", default: true },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Signed in successfully",
                headers: {
                  "Set-Cookie": {
                    description: "Session cookie",
                    schema: { type: "string" },
                  },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/sign-out"] = {
          post: {
            tags: ["Authentication"],
            summary: "Sign out",
            description: "Invalidate the current session",
            security: [{ cookieAuth: [] }],
            responses: {
              200: { description: "Signed out successfully" },
            },
          },
        };

        transformed.paths["/api/auth/get-session"] = {
          get: {
            tags: ["Authentication"],
            summary: "Get current session",
            description: "Retrieve the authenticated user's session",
            security: [{ cookieAuth: [] }],
            responses: {
              200: {
                description: "Session retrieved",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        session: {
                          type: "object",
                          properties: {
                            id: { type: "string" },
                            userId: { type: "string" },
                            expiresAt: { type: "string", format: "date-time" },
                          },
                        },
                        user: {
                          type: "object",
                          properties: {
                            id: { type: "string" },
                            email: { type: "string" },
                            name: { type: "string" },
                            emailVerified: { type: "boolean" },
                          },
                        },
                      },
                    },
                  },
                },
              },
              401: { description: "Not authenticated" },
            },
          },
        };

        // Password Reset endpoints
        // Note: Better Auth uses "request-password-reset" as the endpoint name
        transformed.paths["/api/auth/request-password-reset"] = {
          post: {
            tags: ["Authentication"],
            summary: "Request password reset (Forgot Password)",
            description: "Send a password reset email to the user. This is commonly known as 'Forgot Password' functionality. Returns a success message regardless of whether the email exists (security best practice to prevent user enumeration).",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["email"],
                    properties: {
                      email: { 
                        type: "string", 
                        format: "email",
                        description: "Email address of the user requesting password reset"
                      },
                      redirectTo: { 
                        type: "string", 
                        format: "uri",
                        description: "URL to redirect user to reset their password (e.g., http://localhost:5173/reset-password). The token will be appended as a query parameter.",
                        example: "http://localhost:5173/reset-password"
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Request processed successfully",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        status: { type: "boolean", example: true },
                        message: { 
                          type: "string", 
                          example: "If this email exists in our system, check your email for the reset link" 
                        },
                      },
                    },
                  },
                },
              },
              400: {
                description: "Invalid request (missing or malformed email)",
              },
            },
          },
        };

        transformed.paths["/api/auth/reset-password"] = {
          post: {
            tags: ["Authentication"],
            summary: "Reset password",
            description: "Reset user password using the token received via email. The token is valid for 1 hour and can only be used once.",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["token", "newPassword"],
                    properties: {
                      token: { 
                        type: "string",
                        description: "Password reset token received via email",
                        example: "bhglGq7PlB2fjpNp1hr0JCzv"
                      },
                      newPassword: { 
                        type: "string", 
                        minLength: 8,
                        description: "New password (minimum 8 characters)",
                        example: "NewSecurePassword123!"
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Password reset successfully",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        status: { type: "boolean", example: true },
                      },
                    },
                  },
                },
              },
              400: {
                description: "Invalid or expired token",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        error: { type: "string", example: "Invalid or expired token" },
                      },
                    },
                  },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/change-password"] = {
          post: {
            tags: ["Authentication"],
            summary: "Change password (for logged-in users)",
            description: "Change password for authenticated users. Requires current password for security. User must be logged in (authenticated session required).",
            security: [{ cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["currentPassword", "newPassword"],
                    properties: {
                      currentPassword: { 
                        type: "string",
                        description: "User's current password for verification",
                        example: "CurrentPassword123!"
                      },
                      newPassword: { 
                        type: "string", 
                        minLength: 8,
                        description: "New password (minimum 8 characters)",
                        example: "NewSecurePassword123!"
                      },
                      revokeOtherSessions: {
                        type: "boolean",
                        description: "If true, logs out all other sessions after password change",
                        default: false,
                        example: false
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Password changed successfully",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        user: {
                          type: "object",
                          properties: {
                            id: { type: "string" },
                            email: { type: "string", format: "email" },
                            name: { type: "string" },
                          },
                        },
                        token: {
                          type: "string",
                          nullable: true,
                          description: "New session token (only if revokeOtherSessions was true)",
                        },
                      },
                    },
                  },
                },
              },
              401: {
                description: "Unauthorized - User not logged in or invalid current password",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        error: { type: "string", example: "Invalid current password" },
                      },
                    },
                  },
                },
              },
              400: {
                description: "Bad request - Invalid input",
              },
            },
          },
        };

        // ── Organization endpoints (Better Auth organization plugin) ──────────
        // Served by the /api/auth/* catch-all, so they aren't auto-introspected;
        // documented here the same way the auth endpoints above are. All require
        // an authenticated session; state-changing calls also need an `Origin`
        // header matching a trusted origin (CSRF protection).
        const orgRef = {
          id: { type: "string" },
          name: { type: "string" },
          slug: { type: "string" },
          logo: { type: "string", nullable: true },
          metadata: { type: "string", nullable: true },
          createdAt: { type: "string", format: "date-time" },
        };
        // Pagination meta matching the CRUD engine's list envelope.
        const metaJson = {
          type: "object",
          properties: {
            totalItems: { type: "integer" },
            itemCount: { type: "integer" },
            itemsPerPage: { type: "integer" },
            totalPages: { type: "integer" },
            currentPage: { type: "integer" },
          },
        };
        // Org responses are normalised to the house envelope in the Better Auth
        // plugin, so document them the same way: `{ data }` / `{ data, meta }`.
        const dataEnvelope = (schema: any) => ({
          type: "object",
          properties: { data: schema },
        });
        const listEnvelope = (itemSchema: any) => ({
          type: "object",
          properties: {
            data: { type: "array", items: itemSchema },
            meta: metaJson,
          },
        });
        const orgObject = { type: "object", properties: orgRef };
        const invitationObject = {
          type: "object",
          properties: {
            id: { type: "string" },
            organizationId: { type: "string" },
            email: { type: "string" },
            role: { type: "string", nullable: true },
            status: { type: "string" },
            inviterId: { type: "string" },
            expiresAt: { type: "string", format: "date-time" },
            createdAt: { type: "string", format: "date-time" },
          },
        };
        const okObject = { type: "object" }; // opaque success payload

        transformed.paths["/api/auth/organization/create"] = {
          post: {
            tags: ["Organizations"],
            summary: "Create an organization",
            description:
              "Create a new organization; the caller becomes its `owner` member and it is set active on the session. Requires an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["name", "slug"],
                    properties: {
                      name: { type: "string", example: "Acme Inc" },
                      slug: { type: "string", example: "acme" },
                      logo: { type: "string", nullable: true },
                      metadata: {
                        type: "object",
                        additionalProperties: true,
                        nullable: true,
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Organization created",
                content: {
                  "application/json": { schema: dataEnvelope(orgObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/list"] = {
          get: {
            tags: ["Organizations"],
            summary: "List my organizations",
            description: "List organizations the authenticated user is a member of.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            responses: {
              200: {
                description: "Organizations",
                content: {
                  "application/json": { schema: listEnvelope(orgObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/set-active"] = {
          post: {
            tags: ["Organizations"],
            summary: "Set the active organization",
            description:
              "Switch which organization the current session acts within (drives `request.user.orgId`/`role`). Requires an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      organizationId: { type: "string", nullable: true },
                      organizationSlug: { type: "string", nullable: true },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Active organization updated",
                content: {
                  "application/json": { schema: dataEnvelope(orgObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/get-full-organization"] = {
          get: {
            tags: ["Organizations"],
            summary: "Get active organization (with members)",
            description:
              "Return the active (or specified) organization including its members and pending invitations.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            parameters: [
              {
                name: "organizationId",
                in: "query",
                required: false,
                schema: { type: "string" },
              },
            ],
            responses: {
              200: {
                description: "Organization with members",
                content: {
                  "application/json": { schema: dataEnvelope(orgObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/invite-member"] = {
          post: {
            tags: ["Organizations"],
            summary: "Invite a member",
            description:
              "Invite a user by email to the active organization with a role. Requires an Origin header and an admin/owner role.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["email", "role"],
                    properties: {
                      email: { type: "string", format: "email" },
                      role: {
                        type: "string",
                        enum: ["owner", "admin", "member"],
                        example: "member",
                      },
                      organizationId: { type: "string", nullable: true },
                      resend: { type: "boolean", description: "Reuse an existing pending invitation for this email." },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Invitation created",
                content: {
                  "application/json": { schema: dataEnvelope(invitationObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/accept-invitation"] = {
          post: {
            tags: ["Organizations"],
            summary: "Accept an invitation",
            description:
              "Accept a pending invitation, joining the organization. Requires an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["invitationId"],
                    properties: { invitationId: { type: "string" } },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Invitation accepted",
                content: {
                  "application/json": { schema: dataEnvelope(okObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/update"] = {
          post: {
            tags: ["Organizations"],
            summary: "Update an organization",
            description:
              "Edit an organization's name/slug/logo/metadata. Requires admin/owner and an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["data"],
                    properties: {
                      organizationId: { type: "string", nullable: true },
                      data: {
                        type: "object",
                        properties: {
                          name: { type: "string" },
                          slug: { type: "string" },
                          logo: { type: "string", nullable: true },
                          metadata: {
                            type: "object",
                            additionalProperties: true,
                            nullable: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Organization updated",
                content: {
                  "application/json": { schema: dataEnvelope(orgObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/delete"] = {
          post: {
            tags: ["Organizations"],
            summary: "Delete an organization",
            description:
              "Delete an organization (owner only). Requires an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["organizationId"],
                    properties: { organizationId: { type: "string" } },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Organization deleted",
                content: {
                  "application/json": { schema: dataEnvelope(okObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/update-member-role"] = {
          post: {
            tags: ["Organizations"],
            summary: "Change a member's role",
            description:
              "Update a member's role within the organization. Requires admin/owner and an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["memberId", "role"],
                    properties: {
                      memberId: { type: "string" },
                      role: {
                        type: "string",
                        enum: ["owner", "admin", "member"],
                      },
                      organizationId: { type: "string", nullable: true },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Member role updated",
                content: {
                  "application/json": { schema: dataEnvelope(okObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/remove-member"] = {
          post: {
            tags: ["Organizations"],
            summary: "Remove a member",
            description:
              "Remove a member from the organization. Requires admin/owner and an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["memberIdOrEmail"],
                    properties: {
                      memberIdOrEmail: { type: "string" },
                      organizationId: { type: "string", nullable: true },
                    },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Member removed",
                content: {
                  "application/json": { schema: dataEnvelope(okObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/leave"] = {
          post: {
            tags: ["Organizations"],
            summary: "Leave an organization",
            description:
              "Leave an organization you are a member of. Requires an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["organizationId"],
                    properties: { organizationId: { type: "string" } },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Left organization",
                content: {
                  "application/json": { schema: dataEnvelope(okObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/list-invitations"] = {
          get: {
            tags: ["Organizations"],
            summary: "List invitations",
            description: "List pending invitations for the active organization.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            responses: {
              200: {
                description: "Invitations",
                content: {
                  "application/json": { schema: listEnvelope(invitationObject) },
                },
              },
            },
          },
        };

        transformed.paths["/api/auth/organization/cancel-invitation"] = {
          post: {
            tags: ["Organizations"],
            summary: "Cancel an invitation",
            description:
              "Cancel a pending invitation. Requires admin/owner and an Origin header.",
            security: [{ bearerAuth: [] }, { cookieAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["invitationId"],
                    properties: { invitationId: { type: "string" } },
                  },
                },
              },
            },
            responses: {
              200: {
                description: "Invitation cancelled",
                content: {
                  "application/json": { schema: dataEnvelope(okObject) },
                },
              },
            },
          },
        };

        // Direct file upload is multipart/form-data, which the Zod introspection
        // can't describe — attach the request body shape so docs/clients (Orval)
        // generate a proper file upload.
        const multipartUploads = [
          { path: "/api/v1/files/upload", withPrefix: true },
          { path: "/api/v1/documents/import", withPrefix: false },
        ];
        for (const { path, withPrefix } of multipartUploads) {
          const uploadOp = transformed.paths[path]?.post;
          if (!uploadOp) continue;
          uploadOp.requestBody = {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  required: ["file"],
                  properties: {
                    file: { type: "string", format: "binary" },
                    ...(withPrefix && { prefix: { type: "string" } }),
                  },
                },
              },
            },
          };
        }

        // Remove /docs and /documentation routes from Swagger display
        if (transformed.paths["/docs"]) {
          delete transformed.paths["/docs"];
        }
        if (transformed.paths["/documentation"]) {
          delete transformed.paths["/documentation"];
        }
        
        // Remove any Swagger UI internal routes
        Object.keys(transformed.paths).forEach(path => {
          if (path.startsWith("/documentation/")) {
            delete transformed.paths[path];
          }
        });

        return transformed;
      } catch (_error) {
        // Return the original swagger object if transformation fails
        return swaggerObject;
      }
    },
  });
}

// Re-export registry for use in other parts of the app
export { schemaRegistry } from "./registry/schema-registry";

// Re-export types
export type { JsonSchema, RelationMap, SwaggerDocument } from "./types";
