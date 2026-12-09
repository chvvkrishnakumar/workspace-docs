import autoload from "@fastify/autoload";
import type { FastifyInstance, FastifyPluginOptions } from "fastify";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default async function routes(
  fastify: FastifyInstance,
  options: FastifyPluginOptions
) {
  fastify.register(
    async (instance) => {
      await instance.register(autoload, {
        dir: __dirname,
        indexPattern: /^no-file-will-match$/,
        ignorePattern: /index\.(ts|js)/, 
        dirNameRoutePrefix: true, // Enable to create /users prefix from users.ts
        maxDepth: 1,
        options: { ...options },
      });
    },
    { prefix: "/api/v1" }
  );

  fastify.ready(() => {
    const routeTable = fastify.printRoutes();
    fastify.log.info("Registered routes:");
    console.log(routeTable); // Print routes to console for debugging
  });
}
