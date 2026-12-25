import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { localMaxWorkers } from "../../tools/vitest/max-workers.ts";
import { parkPointer } from "./test/commands";

const scrollbarTests = "src/**/scrollbar.browser.test.tsx";

/** Vitest names each instance in place, so every project needs its own. */
const chromium = (launchOptions = {}) => ({
  enabled: true,
  headless: true,
  provider: playwright({ launchOptions }),
  instances: [{ browser: "chromium" as const }],
  viewport: { width: 800, height: 600 },
  commands: { parkPointer },
});

export default defineConfig({
  test: {
    maxWorkers: localMaxWorkers(),
    projects: [
      {
        test: {
          name: "node",
          environment: "node",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["src/**/*.browser.test.{ts,tsx}"],
        },
      },
      {
        test: {
          name: "browser",
          include: ["src/**/*.browser.test.{ts,tsx}"],
          exclude: [scrollbarTests],
          setupFiles: ["./test/setup.ts"],
          browser: chromium(),
        },
      },
      {
        test: {
          name: "browser-scrollbars",
          include: [scrollbarTests],
          setupFiles: ["./test/setup.ts"],
          /** Playwright hides every scrollbar, so nothing could press one. */
          browser: chromium({ ignoreDefaultArgs: ["--hide-scrollbars"] }),
        },
      },
    ],
  },
});
