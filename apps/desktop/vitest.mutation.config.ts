import { defineConfig } from "vitest/config";
import desktop from "./vitest.config.ts";

/** Vitest projects ignore Stryker's `dir`, so mutation runs get one Node project with only the shared tests. */
export default defineConfig({
  resolve: desktop.resolve,
  test: {
    include: ["src/shared/**/*.test.ts"],
    environment: "node",
  },
});
