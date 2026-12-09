import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import env from "../config/env";
import * as schema from "./schema";

let db: PostgresJsDatabase<typeof schema>;
let client: ReturnType<typeof postgres>;

if (process.env.NODE_ENV === "production") {
  client = postgres(env.DATABASE_URL);
  db = drizzle(client, { schema });
} else {
  const g = global as unknown as {
    __db?: PostgresJsDatabase<typeof schema>;
    __pg?: ReturnType<typeof postgres>;
  };
  if (!g.__db) {
    client = postgres(env.DATABASE_URL);
    g.__pg = client;
    g.__db = drizzle(client, { schema });
  }
  db = g.__db!;
  client = g.__pg!;
}

export type DB = typeof db;
export type Client = typeof client;
export { db, client as pg };

export * as schema from "./schema";
