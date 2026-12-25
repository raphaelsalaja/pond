import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { WxtVitest } from "wxt/testing/vitest-plugin";
import { localMaxWorkers } from "../../tools/vitest/max-workers.ts";

export default defineConfig({
  plugins: [WxtVitest()],
  test: { maxWorkers: localMaxWorkers() },
  resolve: {
    alias: {
      "@pond/ui": resolve(import.meta.dirname, "../../packages/ui/src"),
    },
  },
});
