import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  build: {
    manifest: true,
  },
  resolve: {
    alias: {
      "@domain": fileURLToPath(new URL("./src/domain", import.meta.url)),
      "@app": fileURLToPath(new URL("./src/application", import.meta.url)),
      "@infra": fileURLToPath(new URL("./src/infrastructure", import.meta.url)),
      "@ui": fileURLToPath(new URL("./src/presentation", import.meta.url)),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
});
