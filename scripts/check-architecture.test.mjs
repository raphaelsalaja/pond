import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  declaredWorkspaceDependencyErrors,
  dependencyCycles,
  featureEntryError,
  rootRouteError,
  rendererOwnershipError,
  runtimeImports,
  startupImportErrors,
  windowSandboxError,
} from "./check-architecture.mjs";

void test("runtime graph distinguishes type-only imports and preserves lazy dependencies", () => {
  assert.deepEqual(
    runtimeImports(`
    import type { A } from './types';
    import { type B } from './also-types';
    import { type C, run } from './runtime';
    import './startup';
    export type { D } from './exports';
    export { type E } from './type-exports';
    export { work } from './work';
    const load = () => import('./lazy');
  `),
    ["./runtime", "./startup", "./work", "./lazy"],
  );
});

void test("the startup graph can leave out lazy imports", () => {
  assert.deepEqual(
    runtimeImports(
      "import { a } from './eager'; const load = () => import('./lazy');",
      "module.ts",
      false,
      false,
    ),
    ["./eager"],
  );
});

void test("startup may not statically load what the first window does not need", () => {
  const graph = new Map([
    ["main/index.ts", ["main/window.ts", "electron"]],
    ["main/window.ts", ["main/core/thumbnail.ts"]],
    ["main/core/thumbnail.ts", ["sharp"]],
    ["main/lazy.ts", ["main/background-services.ts"]],
  ]);
  assert.deepEqual(startupImportErrors(graph), [
    "Startup loads sharp before the first window:\n  main/index.ts\n  -> main/window.ts\n  -> main/core/thumbnail.ts\n  -> sharp",
  ]);
  assert.deepEqual(
    startupImportErrors(new Map([["main/index.ts", ["main/window.ts"]]])),
    [],
  );
});

void test("detects cycles while permitting convergent dependencies", () => {
  const graph = new Map([
    ["a", ["b", "leaf"]],
    ["b", ["a", "leaf"]],
    ["leaf", []],
    ["c", ["leaf"]],
    ["self", ["self"]],
  ]);
  assert.deepEqual(dependencyCycles(graph), [["a", "b"], ["self"]]);
});

void test("ownership checks can include type-only imports and exports", () => {
  assert.deepEqual(
    runtimeImports(
      "import type { A } from './owner'; export type { B } from './other';",
      "module.ts",
      true,
    ),
    ["./owner", "./other"],
  );
});

void test("save features cannot depend on Library features", () => {
  assert.match(
    rendererOwnershipError(
      "renderer/src/features/saves/lib/menu.ts",
      "renderer/src/features/library/state/folders.ts",
    ),
    /Save code depends on Library code/,
  );
  assert.equal(
    rendererOwnershipError(
      "renderer/src/features/library/components/grid.tsx",
      "renderer/src/features/saves/components/card.tsx",
    ),
    null,
  );
});

void test("features import other features only through root entries", () => {
  assert.match(
    featureEntryError(
      "renderer/src/features/library/components/grid.tsx",
      "renderer/src/features/saves/state/pool.ts",
    ),
    /bypasses the feature entry/,
  );
  for (const to of [
    "renderer/src/features/saves/index.ts",
    "renderer/src/features/saves/pool.ts",
    "renderer/src/features/library/state/folders.ts",
    "renderer/src/shared/lib/format.ts",
  ]) {
    assert.equal(
      featureEntryError(
        "renderer/src/features/library/components/grid.tsx",
        to,
      ),
      null,
    );
  }
  assert.equal(
    featureEntryError(
      "renderer/src/app/index.tsx",
      "renderer/src/features/saves/state/pool.ts",
    ),
    null,
  );
});

void test("reports imports from undeclared workspace packages", () => {
  const root = mkdtempSync(join(tmpdir(), "pond-architecture-"));
  const app = join(root, "app");
  const shared = join(root, "shared");
  mkdirSync(join(app, "src"), { recursive: true });
  mkdirSync(shared, { recursive: true });
  writeFileSync(join(app, "src/index.ts"), 'import "@pond/shared";\n');
  const packages = [
    { path: app, manifest: { name: "@pond/app" } },
    { path: shared, manifest: { name: "@pond/shared" } },
  ];
  try {
    const errors = declaredWorkspaceDependencyErrors(packages);
    assert.equal(errors.length, 1);
    assert.match(
      errors[0],
      /@pond\/app imports undeclared workspace dependency @pond\/shared/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("reports a root route replaced by the TanStack scaffold", () => {
  assert.equal(
    rootRouteError("createRootRoute({\n  component: RootShell,\n});"),
    null,
  );
  assert.match(
    rootRouteError(
      'createRootRoute({ component: () => <div>Hello "__root__"!</div> });',
    ),
    /must only render RootShell/,
  );
});

const openWindow = (options) =>
  `new BrowserWindow({ webPreferences: { ${options} } })`;

void test("reports a window that leaves the sandbox", () => {
  assert.equal(windowSandboxError("a.ts", openWindow("sandbox: true")), null);
  assert.match(
    windowSandboxError("a.ts", openWindow("sandbox: false")),
    /a\.ts/,
  );
  assert.match(windowSandboxError("a.ts", openWindow("")), /a\.ts/);
});
