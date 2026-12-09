import { z } from "zod";
import env from "./env";

const extendedConfigSchema = z.object({
  server: z.object({
    port: z.number(),
    host: z.string().default("0.0.0.0"),
    logLevel: z.string(),
    nodeEnv: z.string(),
  }),
  database: z.object({ url: z.string() }),
  cors: z.object({
    origins: z.array(z.string()),
    credentials: z.boolean(),
    methods: z.array(z.string()),
  }),
  features: z.object({ enableSwagger: z.boolean().default(true) }),
  rateLimit: z.object({
    enabled: z.boolean(),
    max: z.number(),
    timeWindow: z.union([z.number(), z.string()]),
  }),
  storage: z.object({
    enabled: z.boolean(),
    endpoint: z.string(),
    port: z.number().optional(),
    useSSL: z.boolean(),
    accessKey: z.string(),
    secretKey: z.string(),
    bucket: z.string(),
    documentsBucket: z.string(),
    region: z.string(),
    publicUrl: z.string().optional(),
  }),
});

function buildConfig() {
  const corsOrigins = Array.from(
    new Set(
      [
        env.FRONT_END_URL,
        env.BETTER_AUTH_URL,
        ...(env.NODE_ENV === "production" ? [] : ["http://localhost:5174", "http://localhost:5173"]),
      ].filter((origin): origin is string => Boolean(origin))
    )
  );

  const base = {
    server: {
      port: env.PORT,
      host: env.SERVER_HOST,
      logLevel: env.LOG_LEVEL,
      nodeEnv: env.NODE_ENV,
    },
    database: { url: env.DATABASE_URL },
    cors: {
      origins: corsOrigins,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    },
    features: { enableSwagger: true }, // Temporarily disabled for debugging
    rateLimit: {
      enabled: env.RATE_LIMIT_ENABLED,
      max: env.RATE_LIMIT_MAX,
      timeWindow: env.RATE_LIMIT_WINDOW,
    },
    storage: {
      // Enabled only when the essential connection fields are all present.
      enabled: Boolean(
        env.MINIO_ENDPOINT &&
          env.MINIO_ACCESS_KEY &&
          env.MINIO_SECRET_KEY &&
          env.MINIO_BUCKET
      ),
      endpoint: env.MINIO_ENDPOINT ?? "",
      port: env.MINIO_PORT,
      useSSL: env.MINIO_USE_SSL ?? false,
      accessKey: env.MINIO_ACCESS_KEY ?? "",
      secretKey: env.MINIO_SECRET_KEY ?? "",
      bucket: env.MINIO_BUCKET ?? "",
      documentsBucket: env.MINIO_DOCUMENTS_BUCKET ?? "workspace-documents",
      region: env.MINIO_REGION,
      publicUrl: env.MINIO_PUBLIC_URL,
    },
  };
  return extendedConfigSchema.parse(base);
}

export const config = buildConfig();
export type Config = z.infer<typeof extendedConfigSchema>;
