import { defineConfig } from "vitest/config";
import desktop from "./vitest.config.ts";

/** Vitest projects ignore Stryker's `dir`, so mutation runs get one Node project with only the shared tests. */
export default defineConfig({
  resolve: desktop.resolve,
  test: {
    include: ["src/shared/**/*.test.ts"],
    environment: "node",
    /** On CI, Vitest otherwise adds a job summary for every mutant and overruns GitHub's size limit. */
    reporters: ["default"],
  },
});
