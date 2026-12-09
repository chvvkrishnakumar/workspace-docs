// orval.config.ts
import { defineConfig } from "orval";

const inputTarget =
  process.env.ORVAL_OPENAPI_TARGET || "http://127.0.0.1:3000/documentation/json";

const input = {
  target: inputTarget,
  validation: false,
  parserOptions: {
    strictOpenApi: false,
    allowUnionTypes: true,
    validate: false,
  },
};

const hookOverrides = {
  mutator: {
    path: "./src/services/axiosClient.ts",
    name: "axiosClient",
  },
};

export default defineConfig({
  api: {
    input,
    output: {
      mode: "tags",
      target: "src/services/hooks.ts",
      client: "react-query",
      mock: false,
      prettier: true,
      override: {
        ...hookOverrides,
        fetch: {
          forceSuccessResponse: true,
        },
        mutator: {
          path: "src/services/axiosClient.ts",
          name: "axiosClient",
        },
      },
    },
  },
  zodSchemasGen: {
    input,
    output: {
      mode: "tags",
      target: "src/services/zod",
      client: "zod",
      baseUrl: "",
    },
  },
});
