import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { devElectronDist } from "./prepare-dev-electron.mjs";
import { devElectronEnv } from "./with-dev-electron.mjs";

const roots = [];

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

function tempDir(name) {
  const root = mkdtempSync(join(tmpdir(), name));
  roots.push(root);
  return root;
}

function installElectronPackage(root) {
  mkdirSync(join(root, "node_modules/electron"), { recursive: true });
  mkdirSync(join(root, "build"), { recursive: true });
  writeFileSync(join(root, "package.json"), "{}");
  writeFileSync(
    join(root, "node_modules/electron/package.json"),
    '{"name":"electron","version":"44.4.0"}',
  );
  writeFileSync(join(root, "build/icon.icns"), "pond-icon");
}

function rootWithRuntime() {
  const root = tempDir("pond-with-dev-electron-");
  installElectronPackage(root);
  const cacheRoot = join(root, "cache");
  const dist = devElectronDist({ root, platform: "darwin", cacheRoot });
  mkdirSync(join(dist, "Electron.app"), { recursive: true });
  return { root, cacheRoot, dist };
}

void describe("devElectronEnv", () => {
  void it("points Electron at the cached development runtime on macOS", () => {
    const { root, cacheRoot, dist } = rootWithRuntime();
    const env = {};
    const result = devElectronEnv({ root, platform: "darwin", env, cacheRoot });
    assert.equal(result.ELECTRON_OVERRIDE_DIST_PATH, dist);
    assert.deepEqual(env, {});
  });

  void it("preserves an explicit override", () => {
    const { root, cacheRoot } = rootWithRuntime();
    const env = { ELECTRON_OVERRIDE_DIST_PATH: "/custom/electron" };
    assert.equal(
      devElectronEnv({ root, platform: "darwin", env, cacheRoot }),
      env,
    );
  });

  void it("falls back to the installed Electron when the runtime is absent or not macOS", () => {
    const root = tempDir("pond-with-dev-electron-");
    installElectronPackage(root);
    const cacheRoot = join(root, "cache");
    const env = { KEEP: "1" };
    assert.equal(
      devElectronEnv({ root, platform: "darwin", env, cacheRoot }),
      env,
    );
    assert.equal(
      devElectronEnv({
        root: rootWithRuntime().root,
        platform: "linux",
        env,
      }),
      env,
    );
  });
});

void describe("package launch scripts", () => {
  void it("routes Electron launchers through the development runtime wrapper", () => {
    const packageJson = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    for (const name of [
      "dev",
      "preview",
      "start",
      "sandbox:import-scope",
      "smoke:desktop",
      "smoke:exit",
      "smoke:journeys",
      "smoke:memory",
      "smoke:safari-extension",
      "smoke:folder-tags",
      "smoke:library-trust",
    ]) {
      assert.match(packageJson.scripts[name], /with-dev-electron\.mjs/, name);
    }
  });
});
