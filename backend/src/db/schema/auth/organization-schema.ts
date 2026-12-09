/**
 * Better Auth — Organization plugin schema
 *
 * These tables back the Better Auth `organization` plugin (enabled in
 * `src/lib/auth.ts`) and give the base its multi-tenancy primitive:
 *   - `organization` — a tenant / workspace
 *   - `member`       — a user's membership in an organization, carrying their role
 *   - `invitation`   — pending email invites to join an organization
 *
 * They are declared here purely so Drizzle migrations create/track them; Better
 * Auth manages the rows at runtime. Field names/types mirror the plugin's
 * defaults — keep them in sync if you upgrade better-auth or customise the
 * plugin `schema`. The `session.activeOrganizationId` column the plugin adds is
 * declared on the session table in `better-auth-schema.ts`.
 */

import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import { user } from "./better-auth-schema";

export const organization = pgTable("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  // JSON blob persisted as text by Better Auth.
  metadata: text("metadata"),
  createdAt: timestamp("created_at").notNull(),
});

export const member = pgTable("member", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  // Comma-separated role string managed by Better Auth (default "member").
  role: text("role").notNull().default("member"),
  createdAt: timestamp("created_at").notNull(),
});

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role"),
  status: text("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at").notNull(),
  inviterId: text("inviter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull(),
});

// Auto-generated Zod schemas (handy for typed org routes if you add them).
export const selectOrganizationSchema = createSelectSchema(organization, {
  createdAt: z.union([z.date(), z.string().datetime()]),
});
export const insertOrganizationSchema = createInsertSchema(organization).omit({
  id: true,
  createdAt: true,
});
export const patchOrganizationSchema = insertOrganizationSchema.partial();

export const selectMemberSchema = createSelectSchema(member, {
  createdAt: z.union([z.date(), z.string().datetime()]),
});
export const selectInvitationSchema = createSelectSchema(invitation, {
  expiresAt: z.union([z.date(), z.string().datetime()]),
  createdAt: z.union([z.date(), z.string().datetime()]),
});

export type Organization = z.infer<typeof selectOrganizationSchema>;
export type Member = z.infer<typeof selectMemberSchema>;
export type Invitation = z.infer<typeof selectInvitationSchema>;
