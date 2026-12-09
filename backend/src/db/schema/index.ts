/**
 * Schema Index
 *
 * Import order matters to avoid circular dependencies:
 * 1. Export all table schemas first
 * 2. Export all relations last (after every table is defined)
 *
 * To add a new module:
 *   1. Create `./<module>/<table>.ts` with your pgTable + drizzle-zod schemas
 *   2. (optional) Create `./<module>/relations.ts` with Drizzle `relations(...)`
 *   3. Export the table here under STEP 1 and the relations under STEP 2
 *   4. Run `bun run db:generate` then `bun run db:migrate`
 */

// ========================================
// STEP 1: Export all table schemas
// ========================================

// Better Auth tables (user, session, account, verification)
export * from "./auth/better-auth-schema";

// Better Auth organization plugin tables (organization, member, invitation)
export * from "./auth/organization-schema";

// Add your feature tables here, e.g.:
// export * from "./posts/posts";

// ========================================
// STEP 2: Export all relations (LAST!)
// ========================================

// Add your relations here AFTER all tables are exported, e.g.:
// export * from "./posts/relations";
