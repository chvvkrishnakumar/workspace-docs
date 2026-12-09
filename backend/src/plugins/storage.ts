import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { storage } from "../lib/storage";

/**
 * Object storage plugin
 *
 * Decorates Fastify with the storage service (`fastify.storage`) and, when
 * storage is enabled, ensures the configured bucket exists on startup. A
 * failure to reach storage is logged but does NOT crash the app — the /files
 * routes will surface a clear error at call time instead.
 */
const storagePlugin = async (fastify: FastifyInstance) => {
  fastify.decorate("storage", storage);

  if (storage.enabled) {
    try {
      await storage.ensureBucket();
      fastify.log.info(
        { bucket: storage.bucket },
        "Object storage ready (bucket ensured)"
      );
    } catch (err) {
      fastify.log.error(
        { err },
        "Object storage is configured but unreachable; /files will error until it's available"
      );
    }
  } else {
    fastify.log.info("Object storage disabled (no MINIO_* config)");
  }
};

export default fp(storagePlugin, { name: "storage" });
