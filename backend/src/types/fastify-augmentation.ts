// Fastify type augmentations for auth and cookies
// This file adds `request.user`, `request.cookies`, and `fastify.authenticate` typings
// so our middleware and routes can use them safely.

import type { FastifyReply, FastifyRequest } from 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    // Populated by Better Auth authenticate middleware when a valid session is present
    user?: {
      id: string;
      email: string;
      name: string;
      isActive: boolean;
      // Multi-tenant context resolved from the active organization membership.
      // `orgId` is the tenant key used by the CRUD engine's `tenantField` scoping;
      // `role` drives `requireRole(...)` authorization. Both are undefined when
      // the user has no organization yet (e.g. right after sign-up).
      orgId?: string;
      role?: string;
      session?: {
        id: string;
        expiresAt: Date;
        token?: string;
      };
    };
    // Optional per-request context (correlation id, user id, ...) set by hooks
    context?: {
      correlationId?: string;
      userId?: string;
      [key: string]: unknown;
    };
    // Provide cookies typing consistent with @fastify/cookie to avoid conflicts
    cookies: { [cookieName: string]: string | undefined };
  }

  interface FastifyInstance {
    // Decorated in app.ts to expose our auth preHandler
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    // Decorated in plugins/db.ts
    db: import("../db").DB;
    // Decorated in plugins/storage.ts
    storage: import("../lib/storage").StorageService;
    // Decorated in app.ts
    config: import("../config").Config;
  }
}
