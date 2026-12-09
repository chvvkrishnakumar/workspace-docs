import type { FastifyReply, FastifyRequest } from "fastify";
import { ApiError } from "../errors/api-error";

/**
 * Role-based access control preHandlers.
 *
 * These run AFTER authentication (which populates `request.user.role` from the
 * active organization membership — see middleware/auth.ts). They throw a clean
 * 401/403 via the global error handler when the check fails.
 *
 * Usage on a CRUD resource (writes restricted to admins/owners):
 *   createCrudRouter({
 *     ...,
 *     authenticate: true,                       // engine adds fastify.authenticate
 *     preHandlers: {
 *       create: requireRole("owner", "admin"),
 *       update: requireRole("owner", "admin"),
 *       delete: requireRole("owner", "admin"),
 *     },
 *   })
 *
 * Usage on a custom route:
 *   fastify.get("/admin", { preHandler: [fastify.authenticate, requireRole("admin")] }, handler)
 */

/** Better Auth stores a member's role as a comma-separated string. */
function rolesOf(request: FastifyRequest): string[] {
  const role = request.user?.role;
  if (!role) return [];
  return role
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
}

/**
 * Requires the authenticated user to hold at least one of the given roles in
 * their active organization. Pass no roles to simply require any membership.
 */
export function requireRole(...allowed: string[]) {
  return async function roleGuard(
    request: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> {
    if (!request.user) {
      throw new ApiError(401, "Unauthorized - Please log in");
    }
    if (!request.user.orgId) {
      throw new ApiError(403, "No active organization for this user");
    }
    if (allowed.length === 0) return; // any member is allowed

    const held = rolesOf(request);
    const ok = held.some((role) => allowed.includes(role));
    if (!ok) {
      throw new ApiError(
        403,
        `Forbidden - requires role: ${allowed.join(" or ")}`,
      );
    }
  };
}

/**
 * Requires the user to be acting within an organization (any role). Useful as a
 * guard on tenant-scoped routes before the CRUD engine applies `tenantField`.
 */
export const requireOrg = requireRole();
