import { defineConfig } from 'drizzle-kit';

// Bun automatically loads .env files, no need for dotenv package
export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './src/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/app',
  },
  verbose: true,
  strict: true,
});
