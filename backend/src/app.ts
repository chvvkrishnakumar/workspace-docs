import FastifyCors from "@fastify/cors";
import FastifyHelmet from "@fastify/helmet";
import FastifyCookie from "@fastify/cookie";
import FastifyRateLimit from "@fastify/rate-limit";
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { config } from "./config";
import { globalErrorHandler } from "./errors/error-handler";
import { registerSwagger } from "./lib/swagger";
import dbPlugin from "./plugins/db";
import storagePlugin from "./plugins/storage";
import betterAuthPlugin from "./plugins/better-auth";
import routes from "./routes";
import { requireAuth } from "./middleware/auth";

export async function createApp(
  options: FastifyServerOptions = {}
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.server.logLevel,
    },
    trustProxy: config.server.nodeEnv === "production" ? ["127.0.0.1", "::1"] : false,
    ...options,
  });

  app.decorate("config", config);

  // Configure Fastify to use Zod schemas directly
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(FastifyCors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const allowed = config.cors.origins;
      if (allowed.includes(origin))
        return cb(null, true);
      cb(new Error("Not allowed by CORS"), false);
    },
    credentials: config.cors.credentials,
    methods: config.cors.methods,
  });

  await app.register(FastifyHelmet, { contentSecurityPolicy: false });

  // Global rate limiting. Applies to every route by default; individual CRUD
  // resources can override or disable it via their `rateLimit` config, which
  // surfaces as per-route `config.rateLimit`. Toggle the whole thing with
  // RATE_LIMIT_ENABLED / RATE_LIMIT_MAX / RATE_LIMIT_WINDOW.
  if (config.rateLimit.enabled) {
    await app.register(FastifyRateLimit, {
      global: true,
      max: config.rateLimit.max,
      timeWindow: config.rateLimit.timeWindow,
    });
  }

  await app.register(FastifyCookie, {
    hook: 'onRequest',
  });

  await app.register(dbPlugin);

  // Object storage (MinIO / S3-compatible); no-op when MINIO_* is unset.
  await app.register(storagePlugin);

  // Register Better Auth plugin
  await app.register(betterAuthPlugin);

  if (config.features.enableSwagger) {
    await registerSwagger(app);
  }

  // Expose authenticate preHandler for autoloaded routes
  app.decorate('authenticate', requireAuth);

  await app.register(routes);

  // Set global error handler
  app.setErrorHandler(globalErrorHandler);

  app.get("/docs", async (_request, reply) => reply.redirect("/documentation"));

  return app;
}
