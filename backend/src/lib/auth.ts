import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { db } from "../db";
import * as schema from "../db/schema";
import { member } from "../db/schema";
import { sendEmail } from "../services/email-service";
import { getPasswordResetEmail } from "./email-templates";

const authBaseUrl = process.env.BETTER_AUTH_URL || "http://localhost:3000";
const frontendOrigin =
  process.env.FRONT_END_URL || process.env.FRONTEND_URL || "http://localhost:5173";

const parseUrl = (value: string) => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

const frontendUrl = parseUrl(frontendOrigin);
const backendUrl = parseUrl(authBaseUrl);
const isLocalFrontend = /^http:\/\/localhost(?::\d+)?$/i.test(frontendOrigin);
// "Cross-site" for cookies is decided by protocol + hostname, NOT port:
// localhost:5173 and localhost:3000 are the SAME site, so a plain
// `SameSite=Lax` (non-Secure) cookie works in local dev over http. Only a
// different protocol/hostname (real cross-site prod) needs `SameSite=None; Secure`.
const isCrossSite =
  !!frontendUrl &&
  !!backendUrl &&
  (frontendUrl.protocol !== backendUrl.protocol ||
    frontendUrl.hostname !== backendUrl.hostname);

export const auth = betterAuth({
  baseURL: authBaseUrl,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: schema, // Pass the schema explicitly
  }),
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    minPasswordLength: 8,
    sendResetPassword: async ({ user, url }) => {
      // Load email templates from separate files
      const emailContent = getPasswordResetEmail({
        userName: user.name || undefined,
        resetUrl: url,
        year: new Date().getFullYear(),
      });

      // Send email using the email service (singleton transporter)
      await sendEmail({
        to: user.email,
        subject: "Reset Your Password",
        html: emailContent.html,
        text: emailContent.text,
      });
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // 1 day (update session when older than this)
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60, // 5 minutes
    },
  },
  databaseHooks: {
    session: {
      create: {
        // Users register WITHOUT an organization. Once they create one
        // (/organization/create) or accept an invite, this hook defaults a new
        // session's active org to their first membership so they get a tenant
        // context on login. Users with no membership simply have no active org
        // (request.user.orgId is undefined) until they create or join one.
        before: async (session) => {
          if (session.activeOrganizationId) return;
          const [firstMembership] = await db
            .select({ organizationId: member.organizationId })
            .from(member)
            .where(eq(member.userId, session.userId))
            .limit(1);
          return {
            data: {
              ...session,
              activeOrganizationId: firstMembership?.organizationId ?? null,
            },
          };
        },
      },
    },
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      enabled: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    },
  },
  advanced: {
    cookiePrefix: "app",
    // Cross-site frontends (Netlify/GitHub Pages) require `SameSite=None; Secure`.
    useSecureCookies: isCrossSite ? true : !isLocalFrontend,
    defaultCookieAttributes: {
      sameSite: isCrossSite ? "none" : "lax",
      secure: isCrossSite ? true : !isLocalFrontend,
    },
    database: {
      generateId: () => crypto.randomUUID(),
    },
    crossSubDomainCookies: {
      enabled: false,
    },
  },
  trustedOrigins: [
    frontendOrigin,
    process.env.BETTER_AUTH_URL || "http://localhost:3000",
    "http://localhost:5174",
  ],
  plugins: [
    // Multi-tenancy primitive: organizations, memberships, invitations, and an
    // active-organization on the session. Exposes /api/auth/organization/*
    // endpoints (create/update/delete org, invite/accept/cancel, set-active,
    // update-member-role, remove-member, leave, list, …).
    //
    // Roles & permissions: defaults to owner/admin/member, each with a built-in
    // permission set over organization/member/invitation actions. To define your
    // own roles/permissions, pass `ac` (from `createAccessControl`) + `roles`
    // here, or enable `dynamicAccessControl` to create roles at runtime. The
    // member's role string is what `requireRole(...)` checks on the backend.
    organization({
      // Deliver invitations created by /organization/invite-member. Without this
      // the invitation row is still created but no email goes out. Customise the
      // template/URL to match your frontend's accept-invitation route.
      sendInvitationEmail: async (data) => {
        if (!process.env.SMTP_HOST) return; // The inviter can copy the invitation link.
        const inviteUrl = `${frontendOrigin}/accept-invitation/${data.id}`;
        const orgName = data.organization?.name ?? "an organization";
        const inviter =
          data.inviter?.user?.name || data.inviter?.user?.email || "A teammate";
        await sendEmail({
          to: data.email,
          subject: `You've been invited to join ${orgName}`,
          html: `<p>${inviter} invited you to join <strong>${orgName}</strong>.</p>
<p><a href="${inviteUrl}">Accept the invitation</a></p>
<p>Or paste this link into your browser:<br>${inviteUrl}</p>`,
          text: `${inviter} invited you to join ${orgName}.\nAccept: ${inviteUrl}`,
        }).catch(() => console.warn("Invitation email could not be sent. The invitation link is still valid."));
      },
    }),
  ],
});
