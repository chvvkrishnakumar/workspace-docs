/**
 * Better Auth Schema
 * 
 * This file contains the Better Auth tables that are managed by the library.
 * These tables are required for Better Auth to function properly.
 * 
 * Note: Better Auth uses its own table definitions internally, but we need to
 * declare them here for Drizzle migrations to work properly.
 */

import { pgTable, text, timestamp, boolean } from 'drizzle-orm/pg-core';
import { createInsertSchema, createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';

/**
 * Better Auth User Table
 * Managed by Better Auth - extends our custom users table
 */
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

// Auto-generated Zod schemas from Drizzle schema
export const selectUserSchema = createSelectSchema(user, {
  createdAt: z.union([z.date(), z.string().datetime()]),
  updatedAt: z.union([z.date(), z.string().datetime()]),
});
export const insertUserSchema = createInsertSchema(user).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const patchUserSchema = insertUserSchema.partial();

// Type exports
export type User = z.infer<typeof selectUserSchema>;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type PatchUser = z.infer<typeof patchUserSchema>;

/**
 * Better Auth Session Table
 */
export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull(),
  // Added by the Better Auth organization plugin: the org the session is
  // currently acting within. Drives `request.user.orgId` (see middleware/auth).
  activeOrganizationId: text('active_organization_id'),
});

// Auto-generated Zod schemas
export const selectSessionSchema = createSelectSchema(session, {
  expiresAt: z.union([z.date(), z.string().datetime()]),
  createdAt: z.union([z.date(), z.string().datetime()]),
  updatedAt: z.union([z.date(), z.string().datetime()]),
});
export const insertSessionSchema = createInsertSchema(session).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// Type exports
export type Session = z.infer<typeof selectSessionSchema>;
export type InsertSession = z.infer<typeof insertSessionSchema>;

/**
 * Better Auth Account Table (for OAuth providers)
 */
export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

// Auto-generated Zod schemas
export const selectAccountSchema = createSelectSchema(account, {
  accessTokenExpiresAt: z.union([z.date(), z.string().datetime()]).nullable().optional(),
  refreshTokenExpiresAt: z.union([z.date(), z.string().datetime()]).nullable().optional(),
  createdAt: z.union([z.date(), z.string().datetime()]),
  updatedAt: z.union([z.date(), z.string().datetime()]),
});
export const insertAccountSchema = createInsertSchema(account).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// Type exports
export type Account = z.infer<typeof selectAccountSchema>;
export type InsertAccount = z.infer<typeof insertAccountSchema>;

/**
 * Better Auth Verification Table (for email verification, password reset)
 */
export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
});

// Auto-generated Zod schemas
export const selectVerificationSchema = createSelectSchema(verification, {
  expiresAt: z.union([z.date(), z.string().datetime()]),
  createdAt: z.union([z.date(), z.string().datetime()]).nullable().optional(),
  updatedAt: z.union([z.date(), z.string().datetime()]).nullable().optional(),
});
export const insertVerificationSchema = createInsertSchema(verification).omit({
  id: true,
});

// Type exports
export type Verification = z.infer<typeof selectVerificationSchema>;
export type InsertVerification = z.infer<typeof insertVerificationSchema>;
