import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import fp from 'fastify-plugin';
import { auth } from '../lib/auth';

/**
 * Organization endpoints are served by Better Auth's catch-all, so their raw
 * responses don't match the rest of the API's envelope (`{ data }` for a single
 * resource, `{ data, meta }` for a list). We normalise ONLY `/api/auth/
 * organization/*` success responses here so the generated frontend client sees
 * a consistent shape across all endpoints.
 *
 * NOTE: this means org endpoints must be consumed via the standard API client
 * (the documented / Orval-generated hooks), NOT Better Auth's `authClient.
 * organization.*` methods, which expect the raw shape. Sign-in/up/session and
 * every other auth endpoint are left untouched.
 */
const ORG_PATH_PREFIX = '/api/auth/organization/';

function isOrgPath(url: string): boolean {
  return url.split('?')[0].startsWith(ORG_PATH_PREFIX);
}

/** Pagination meta matching the CRUD engine's shape for a full (unpaged) list. */
function fullListMeta(count: number) {
  return {
    totalItems: count,
    itemCount: count,
    itemsPerPage: count,
    totalPages: count > 0 ? 1 : 0,
    currentPage: 1,
  };
}

/** Wraps a successful org response in the house envelope; leaves errors as-is. */
function wrapOrgResponse(status: number, body: unknown): unknown {
  if (status < 200 || status >= 300) return body; // don't reshape error bodies
  if (Array.isArray(body)) {
    return { data: body, meta: fullListMeta(body.length) };
  }
  return { data: body };
}

/**
 * Better Auth Plugin for Fastify
 *
 * This plugin integrates Better Auth with Fastify by:
 * 1. Mounting all Better Auth routes at /api/auth/*
 * 2. Handling authentication requests
 * 3. Managing sessions via cookies
 */
async function betterAuthPlugin(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions
) {
  const handler = async (request: any, reply: any) => {
    try {
      // Create a stable request URL (preserve host:port and proxy headers on VM/prod).
      const forwardedProto = request.headers["x-forwarded-proto"];
      const forwardedHost = request.headers["x-forwarded-host"];
      const protocol =
        (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) ||
        request.protocol ||
        "http";
      const host =
        (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ||
        request.headers.host ||
        request.host ||
        request.hostname;
      const url = `${protocol}://${host}${request.url}`;
      
      // Get the request body
      let body: any = undefined;
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        body = request.body;
      }

      // Create Web Request
      const webRequest = new Request(url, {
        method: request.method,
        headers: request.headers as Record<string, string>,
        body: body ? JSON.stringify(body) : undefined,
      });

      // Call Better Auth handler
      const response = await auth.handler(webRequest);

      // Set status code
      reply.code(response.status);

      // Copy response headers (preserve multiple Set-Cookie headers).
      const getSetCookie = (response.headers as any).getSetCookie;
      if (typeof getSetCookie === "function") {
        const setCookies = getSetCookie.call(response.headers) as string[];
        if (setCookies.length > 0) {
          reply.raw.setHeader("set-cookie", setCookies);
        }
      } else {
        const setCookieHeader = response.headers.get("set-cookie");
        if (setCookieHeader) {
          reply.header("set-cookie", setCookieHeader);
        }
      }

      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === "set-cookie") return;
        reply.header(key, value);
      });

      // Get response body
      const responseBody = await response.text();
      
      // Try to parse as JSON, otherwise send as text. Organization endpoints are
      // reshaped into the house `{ data }` / `{ data, meta }` envelope; all other
      // auth endpoints pass through unchanged.
      try {
        const jsonBody = JSON.parse(responseBody);
        const payload = isOrgPath(request.url)
          ? wrapOrgResponse(response.status, jsonBody)
          : jsonBody;
        return reply.send(payload);
      } catch {
        return reply.send(responseBody);
      }
    } catch (error) {
      fastify.log.error({ error, stack: error instanceof Error ? error.stack : undefined }, 'Better Auth handler error');
      console.error('Better Auth Error:', error);
      reply.code(500);
      return { error: 'Authentication error', details: error instanceof Error ? error.message : 'Unknown error' };
    }
  };

  // Mount Better Auth handler for all /api/auth/* routes
  fastify.all('/api/auth/*', handler);

  // Add auth instance to Fastify for easy access in routes
  fastify.decorate('auth', auth);

  fastify.log.info('Better Auth plugin registered at /api/auth/*');
}

export default fp(betterAuthPlugin, {
  name: 'better-auth-plugin',
});

// Type augmentation for TypeScript
declare module 'fastify' {
  interface FastifyInstance {
    auth: typeof auth;
  }
}
