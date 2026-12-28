import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { localMaxWorkers } from "../../tools/vitest/max-workers.ts";
import { reachesBrowserTests } from "./browser-filter.ts";
import { isolatedTests } from "./test/shared-worker.ts";

const stub = (p: string) =>
  fileURLToPath(new URL(`./test/stubs/${p}`, import.meta.url));

const rendererTypeScriptTests = [
  "src/renderer/src/features/excerpts/lib/open.test.ts",
  "src/renderer/src/features/saves/components/viewers/text-viewer/excerpt-reveal.test.ts",
  "src/renderer/src/features/saves/components/viewers/file-viewer/pdf/excerpt-geometry.test.ts",
  "src/renderer/src/features/saves/components/viewers/file-viewer/pdf/page-highlights.test.ts",
  "src/renderer/src/shared/markdown-editor/list-tab.test.ts",
  "src/renderer/src/shared/lib/editable-target.test.ts",
  "src/renderer/src/shared/lib/paint-theme.test.ts",
  "src/renderer/src/shared/lib/settled-resize.test.ts",
  "src/renderer/src/shared/hooks/use-scroll-restoration.test.ts",
  "src/renderer/src/features/saves/lib/eagle-baseline-menu.test.ts",
  "src/renderer/src/features/saves/lib/menu.test.ts",
  "src/renderer/src/features/saves/lib/preview-step.test.ts",
  "src/renderer/src/features/saves/lib/select.test.ts",
  "src/renderer/src/features/saves/lib/selection.test.ts",
  "src/renderer/src/features/saves/lib/viewer-memory.test.ts",
  "src/renderer/src/features/saves/components/viewers/safe-web-viewer/sanitize.test.ts",
  "src/renderer/src/features/explore/lib/close-explore.test.ts",
  "src/renderer/src/features/library/state/library-chrome.test.ts",
  "src/renderer/src/features/library/state/shell-state.test.ts",
  "src/renderer/src/features/library/state/saved-views.test.ts",
  "src/renderer/src/features/library/state/view-store.test.ts",
  "src/renderer/src/features/library/state/folder-appearance.test.ts",
  "src/renderer/src/features/library/lib/folder-appearance-menu.test.ts",
  "src/renderer/src/features/library/components/view/empty-gallery-menu.test.ts",
  "src/renderer/src/features/library/components/new-menu/spec.test.ts",
  "src/renderer/src/features/library/components/folder-sidebar/folder-cover.test.ts",
  "src/renderer/src/features/agent/state/chat-transport.test.ts",
  "src/renderer/src/features/canvas/state/minimap.test.ts",
];

const browserTests = "src/**/*.browser.test.{ts,tsx}";

const nodeTests = "src/**/*.test.ts";
const notNodeTests = [...rendererTypeScriptTests, browserTests];
const isolatedNodeTests = isolatedTests(nodeTests, notNodeTests);

/** Starting this project takes several times longer than most test files. */
const usesBrowser = reachesBrowserTests(
  process.argv.slice(2),
  import.meta.dirname,
  browserTests,
);

const browserProject = {
  /**
   * Pages that load lazily, such as Settings → Sync, import these only after a test starts.
   * Finding them then makes Vite re-optimize and reload the page under the running test.
   */
  optimizeDeps: {
    include: ["uqr", "@tanstack/react-virtual"],
  },
  test: {
    name: "browser",
    include: [browserTests],
    setupFiles: ["./test/browser-setup.ts"],
    browser: {
      enabled: true,
      headless: true,
      /** Headless Chromium otherwise denies `navigator.clipboard`. */
      provider: playwright({
        contextOptions: {
          permissions: ["clipboard-read", "clipboard-write"],
        },
      }),
      instances: [{ browser: "chromium" }],
      viewport: { width: 1280, height: 800 },
    },
  },
};

const MAC_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) jsdom";

export default defineConfig({
  /** electron-vite resolves `?asset` in the app. Here Vite has to know the file isn't code. */
  assetsInclude: ["**/*.gz"],
  resolve: {
    alias: {
      electron: stub("electron.ts"),
      "electron-log/main.js": stub("electron-log.ts"),
      /** Without Electron, the renderer logger stalls the jsdom worker forever. */
      "electron-log/renderer": stub("electron-log.ts"),
      "@": fileURLToPath(new URL("./src/renderer/src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@pond/render": fileURLToPath(
        new URL("../../packages/render/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    maxWorkers: localMaxWorkers(),
    execArgv: [
      "--import",
      new URL("./test/exit-with-vitest.mjs", import.meta.url).href,
    ],
    projects: [
      {
        test: {
          name: "node",
          include: isolatedNodeTests,
          environment: "node",
        },
      },
      {
        test: {
          name: "node-shared",
          include: [nodeTests, "browser-filter.test.ts", "start-chunk.test.ts"],
          exclude: [...notNodeTests, ...isolatedNodeTests],
          environment: "node",
          isolate: false,
        },
      },
      {
        test: {
          name: "renderer",
          include: ["src/**/*.test.tsx", ...rendererTypeScriptTests],
          exclude: [browserTests],
          environment: "jsdom",
          /** Pond ships only on macOS; a Mac user agent keeps `Mod` as ⌘ where jsdom would otherwise read as Linux. */
          environmentOptions: { jsdom: { userAgent: MAC_USER_AGENT } },
          setupFiles: ["./test/renderer-setup.ts"],
        },
      },
      ...(usesBrowser ? [browserProject] : []),
    ],
  },
});
