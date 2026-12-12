import { defineConfig } from "vitest/config";
import { tmpdir } from "node:os";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    env: { SHORE_DATA_DIR: path.join(tmpdir(), "shore-test-data") },
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
