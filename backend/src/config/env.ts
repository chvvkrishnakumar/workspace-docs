/* eslint-disable node/no-process-env */
import { config } from "dotenv";
import { expand } from "dotenv-expand";
import { ZodError, z } from "zod";

if (process.env.NODE_ENV !== "production") {
  const result = config();
  if (result.parsed) expand(result);
}

const stringBoolean = z.coerce
  .string()
  .transform((val) => val === "true")
  .default("false");

const EnvSchema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().default(3000),
  SERVER_HOST: z.string().default("0.0.0.0"),
  DB_HOST: z.string().optional().default("localhost"),
  DB_USER: z.string().optional().default("postgres"),
  DB_PASSWORD: z.string().optional().default("postgres"),
  DB_NAME: z.string().optional().default("app"),
  DB_PORT: z.coerce.number().optional().default(5432),
  DATABASE_URL: z.string(),
  DB_MIGRATING: stringBoolean,
  DB_SEEDING: stringBoolean,
  LOG_LEVEL: z.string().default("info"),
  // Rate limiting (global defaults; per-route overrides live in CRUD config)
  RATE_LIMIT_ENABLED: z.coerce
    .string()
    .transform((val) => val !== "false")
    .default("true"),
  RATE_LIMIT_MAX: z.coerce.number().optional().default(100),
  RATE_LIMIT_WINDOW: z.string().optional().default("1 minute"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Better Auth Configuration
  BETTER_AUTH_SECRET: z.string().optional(),
  BETTER_AUTH_URL: z.string().optional(),
  FRONT_END_URL: z.string().optional(),
  // Email/SMTP Configuration
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_SECURE: stringBoolean.optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  // Object storage (MinIO / S3-compatible). All optional: when the core fields
  // are unset the storage feature is disabled and /files returns 503.
  MINIO_ENDPOINT: z.string().optional(),
  MINIO_PORT: z.coerce.number().optional(),
  MINIO_USE_SSL: stringBoolean.optional(),
  MINIO_ACCESS_KEY: z.string().optional(),
  MINIO_SECRET_KEY: z.string().optional(),
  MINIO_BUCKET: z.string().optional(),
  MINIO_DOCUMENTS_BUCKET: z.string().optional(),
  MINIO_REGION: z.string().optional().default("us-east-1"),
  // Public base URL for objects (e.g. a CDN or public bucket host). Optional —
  // when set, the API can return direct URLs in addition to presigned ones.
  MINIO_PUBLIC_URL: z.string().optional(),
});

export type EnvSchema = z.infer<typeof EnvSchema>;

let parsedEnv: EnvSchema;
try {
  parsedEnv = EnvSchema.parse(process.env);
} catch (error) {
  if (error instanceof ZodError) {
    const e = new Error("Environment validation failed");
    e.stack = "";
    throw e;
  }
  throw error;
}

export default parsedEnv;
