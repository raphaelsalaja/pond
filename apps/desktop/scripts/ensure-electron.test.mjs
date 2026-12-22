import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  mkdirSync,
  realpathSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  acquireElectronInstallLock,
  electronInstallLockDirectory,
  ensureElectron,
} from "./ensure-electron.mjs";

const roots = [];

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

function tempDir(name) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), name)));
  roots.push(root);
  return root;
}

const executablePath = "Electron.app/Contents/MacOS/Electron";

function writeRuntime(electronDir) {
  const executable = join(electronDir, "dist", executablePath);
  mkdirSync(join(executable, ".."), { recursive: true });
  writeFileSync(executable, "electron-binary");
  chmodSync(executable, 0o755);
  writeFileSync(join(electronDir, "dist/version"), "v44.4.0");
  writeFileSync(join(electronDir, "path.txt"), executablePath);
}

function electronFixture({ installed = true } = {}) {
  const root = tempDir("pond-ensure-electron-");
  const electronDir = join(root, "node_modules/electron");
  mkdirSync(electronDir, { recursive: true });
  writeFileSync(join(root, "package.json"), "{}");
  writeFileSync(
    join(electronDir, "package.json"),
    '{"name":"electron","version":"44.4.0","main":"index.js"}',
  );
  writeFileSync(
    join(electronDir, "index.js"),
    `module.exports = require("node:path").join(__dirname, ${JSON.stringify(`dist/${executablePath}`)});\n`,
  );
  writeFileSync(join(electronDir, "install.js"), "");
  if (installed) writeRuntime(electronDir);
  return { root, electronDir };
}

void describe("ensureElectron", () => {
  void it("does not install when the runtime is already complete", async () => {
    const { root, electronDir } = electronFixture();
    const executable = await ensureElectron({
      root,
      platform: "darwin",
      lockRoot: tempDir("pond-electron-locks-"),
      spawnImpl: () => {
        throw new Error("unexpected install");
      },
      log: () => {},
    });
    assert.equal(executable, join(electronDir, "dist", executablePath));
  });

  void it("runs the Electron installer when the runtime is missing", async () => {
    const { root, electronDir } = electronFixture({ installed: false });
    const installs = [];
    const executable = await ensureElectron({
      root,
      platform: "darwin",
      lockRoot: tempDir("pond-electron-locks-"),
      spawnImpl: (command, args) => {
        installs.push([command, args]);
        const child = new EventEmitter();
        queueMicrotask(() => {
          writeRuntime(electronDir);
          child.emit("close", 0);
        });
        return child;
      },
      log: () => {},
    });
    assert.equal(installs.length, 1);
    assert.equal(installs[0][1][0], join(electronDir, "install.js"));
    assert.equal(executable, join(electronDir, "dist", executablePath));
  });

  void it("fails when the installer leaves an incomplete runtime", async () => {
    const { root } = electronFixture({ installed: false });
    await assert.rejects(
      ensureElectron({
        root,
        platform: "darwin",
        lockRoot: tempDir("pond-electron-locks-"),
        spawnImpl: () => {
          const child = new EventEmitter();
          queueMicrotask(() => child.emit("close", 0));
          return child;
        },
        log: () => {},
      }),
      /Electron runtime is incomplete/,
    );
  });
});

void describe("acquireElectronInstallLock", () => {
  void it("excludes concurrent installers for the same Electron package", async () => {
    const { electronDir } = electronFixture();
    const lockRoot = tempDir("pond-electron-locks-");
    const release = await acquireElectronInstallLock(electronDir, { lockRoot });

    await assert.rejects(
      acquireElectronInstallLock(electronDir, {
        lockRoot,
        timeoutMs: 20,
        waitMs: 1,
        sleep: () => Promise.resolve(),
      }),
      /timed out waiting/,
    );

    await release();
    const second = await acquireElectronInstallLock(electronDir, { lockRoot });
    await second();
  });

  void it("reclaims a stale lock left by a crashed installer", async () => {
    const { electronDir } = electronFixture();
    const lockRoot = tempDir("pond-electron-locks-");
    const lockDir = electronInstallLockDirectory(electronDir, lockRoot);
    mkdirSync(lockDir, { recursive: true });
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockDir, old, old);

    const release = await acquireElectronInstallLock(electronDir, {
      lockRoot,
      staleMs: 1,
    });
    await release();
  });
});
