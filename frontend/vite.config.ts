import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { TanStackRouterVite } from "@tanstack/router-vite-plugin";
import path from "path";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const { DOCUMENTS_API_TARGET } = loadEnv(mode, process.cwd(), "DOCUMENTS_API_TARGET");

  return {
    server: {
      host: "localhost",
      port: 5174,
      proxy: {
        "/api": {
          target: DOCUMENTS_API_TARGET || "http://localhost:3000",
          changeOrigin: true,
        },
      },
    },
    plugins: [
      TanStackRouterVite({
        autoCodeSplitting: true,
        routesDirectory: "./src/routes",
        generatedRouteTree: "./src/routeTree.gen.ts",
      }),
      react(),
      tailwindcss(),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
