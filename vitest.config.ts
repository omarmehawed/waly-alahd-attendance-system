import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: [
      "tests/unit/**/*.test.ts",
      "tests/attendance-scenarios/**/*.test.ts",
      "src/**/*.test.ts",
    ],
    globals: false,
    testTimeout: 20_000,
  },
});
