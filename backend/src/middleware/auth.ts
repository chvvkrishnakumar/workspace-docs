import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt } from 'drizzle-orm';
import { ApiError } from '../errors/api-error';
import { db } from '../db';
import { member, session, user } from '../db/schema';
import { auth } from '../lib/auth';

/**
 * Resolves the multi-tenant context for a request from the session's active
 * organization (falling back to the user's first membership). Returns the org
 * id used for CRUD `tenantField` scoping and the membership role used by
 * `requireRole(...)`. Both are undefined when the user belongs to no org yet.
 */
async function resolveOrgContext(
  userId: string,
  activeOrganizationId?: string | null,
): Promise<{ orgId?: string; role?: string }> {
  const [membership] = activeOrganizationId
    ? await db
        .select({ orgId: member.organizationId, role: member.role })
        .from(member)
        .where(
          and(eq(member.userId, userId), eq(member.organizationId, activeOrganizationId)),
        )
        .limit(1)
    : await db
        .select({ orgId: member.organizationId, role: member.role })
        .from(member)
        .where(eq(member.userId, userId))
        .limit(1);

  return { orgId: membership?.orgId, role: membership?.role };
}

/**
 * Authentication middleware using Better Auth
 * 
 * Verifies the session from cookies and populates request.user with user info.
 */
export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  try {
    // Get session from Better Auth
    const authSession = await auth.api.getSession({
      headers: request.headers as Record<string, string>,
    });

    if (authSession?.user) {
      const { orgId, role } = await resolveOrgContext(
        authSession.user.id,
        (authSession.session as { activeOrganizationId?: string | null })
          ?.activeOrganizationId,
      );
      // Populate request.user for downstream middleware/handlers
      request.user = {
        id: authSession.user.id,
        email: authSession.user.email,
        name: authSession.user.name,
        isActive: true,
        orgId,
        role,
        session: authSession.session,
      };
      return;
    }

    // Fallback for cross-site deployments where cookies can be blocked:
    // accept Better Auth session token from Authorization: Bearer <token>.
    const authorizationHeader = request.headers.authorization;
    const bearerToken =
      typeof authorizationHeader === 'string' && authorizationHeader.startsWith('Bearer ')
        ? authorizationHeader.slice('Bearer '.length).trim()
        : null;

    if (!bearerToken) {
      throw new ApiError(401, 'Unauthorized - Please log in');
    }

    const now = new Date();
    const rows = await db
      .select({
        sessionId: session.id,
        expiresAt: session.expiresAt,
        activeOrganizationId: session.activeOrganizationId,
        userId: user.id,
        userEmail: user.email,
        userName: user.name,
      })
      .from(session)
      .innerJoin(user, eq(session.userId, user.id))
      .where(and(eq(session.token, bearerToken), gt(session.expiresAt, now)))
      .limit(1);

    const tokenSession = rows[0];
    if (!tokenSession) {
      throw new ApiError(401, 'Unauthorized - Please log in');
    }

    const { orgId, role } = await resolveOrgContext(
      tokenSession.userId,
      tokenSession.activeOrganizationId,
    );

    // Populate request.user for downstream middleware/handlers
    request.user = {
      id: tokenSession.userId,
      email: tokenSession.userEmail,
      name: tokenSession.userName,
      isActive: true,
      orgId,
      role,
      session: {
        id: tokenSession.sessionId,
        expiresAt: tokenSession.expiresAt,
      },
    };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    request.log.error(error, 'Authentication error');
    throw new ApiError(401, 'Authentication failed');
  }
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await authenticate(request, reply);
}

export async function optionalAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    await authenticate(request, reply);
  } catch (_error) {
    // Ignore authentication errors for optional auth
    // Don't set request.user to undefined, just leave it unset
  }
}
