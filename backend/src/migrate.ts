import config from "../drizzle.config";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

async function ensureDatabase(connectionString: string) {
  const target = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(target.protocol) || target.pathname.length < 2) {
    throw new Error("DATABASE_URL must be a PostgreSQL URL with a database name");
  }
  const name = decodeURIComponent(target.pathname.slice(1));

  const client = postgres(connectionString, { max: 1 });
  try {
    await client`select 1`;
    return;
  } catch (error) {
    if ((error as { code?: string }).code !== "3D000") throw error;
  } finally {
    await client.end();
  }

  target.pathname = "/postgres";
  const admin = postgres(target.toString(), { max: 1 });
  try {
    await admin`create database ${admin(name)}`;
    console.log("Created the configured PostgreSQL database");
  } catch (error) {
    if ((error as { code?: string }).code !== "42P04") throw error;
  } finally {
    await admin.end();
  }
}

async function runMigrations() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL in backend/.env");
  await ensureDatabase(connectionString);
  const pg = postgres(connectionString, { max: 1, onnotice: () => {} });
  try {
    const db = drizzle(pg);
    // eslint-disable-next-line no-console
    console.log("Running backend migrations...");
    await migrate(db, { migrationsFolder: config.out ?? "./src/migrations" });
    // eslint-disable-next-line no-console
    console.log("✅ Backend migrations completed");
  } finally {
    await pg.end();
  }
}

runMigrations().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("❌ Backend migration failed:", err?.message || err);
  process.exit(1);
});
