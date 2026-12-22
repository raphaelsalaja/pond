#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const appRoot = resolve(import.meta.dirname, "..");
const LOCK_WAIT_MS = 200;
const LOCK_TIMEOUT_MS = 30 * 60 * 1000;
const LOCK_STALE_MS = 10 * 60 * 1000;

function platformPath(platform) {
  switch (platform) {
    case "mas":
    case "darwin":
      return "Electron.app/Contents/MacOS/Electron";
    case "freebsd":
    case "openbsd":
    case "linux":
      return "electron";
    case "win32":
      return "electron.exe";
    default:
      throw new Error(
        `Electron builds are not available on platform: ${platform}`,
      );
  }
}

export function electronRuntimeInstalled({
  electronDir,
  version,
  platform = process.platform,
}) {
  const executablePath = platformPath(platform);
  try {
    return (
      readFileSync(join(electronDir, "dist/version"), "utf8").replace(
        /^v/,
        "",
      ) === version &&
      readFileSync(join(electronDir, "path.txt"), "utf8") === executablePath &&
      existsSync(join(electronDir, "dist", executablePath))
    );
  } catch {
    return false;
  }
}

export function electronInstallLockDirectory(electronDir, lockRoot) {
  const key = createHash("sha256")
    .update(electronDir)
    .digest("hex")
    .slice(0, 16);
  return join(
    lockRoot ?? join(tmpdir(), "pond-electron-install-locks"),
    `${key}.lock`,
  );
}

function heartbeat(lockDir) {
  const beat = () => {
    const now = new Date();
    void utimes(lockDir, now, now).catch((/** @type {unknown} */ error) => {
      if (error?.code !== "ENOENT") {
        console.error("[pond] unable to refresh Electron install lock:", error);
      }
    });
  };
  const timer = setInterval(beat, 30_000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function acquireElectronInstallLock(
  electronDir,
  {
    lockRoot,
    waitMs = LOCK_WAIT_MS,
    timeoutMs = LOCK_TIMEOUT_MS,
    staleMs = LOCK_STALE_MS,
    sleep = (ms) =>
      new Promise((resolveSleep) => {
        setTimeout(resolveSleep, ms);
      }),
  } = {},
) {
  const lockDir = electronInstallLockDirectory(electronDir, lockRoot);
  const deadline = Date.now() + timeoutMs;
  await mkdir(dirname(lockDir), { recursive: true });

  while (true) {
    try {
      await mkdir(lockDir);
      const stopHeartbeat = heartbeat(lockDir);
      return async () => {
        stopHeartbeat();
        await rm(lockDir, { recursive: true, force: true });
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() >= deadline) {
        throw new Error(
          `timed out waiting for Electron install lock: ${lockDir}`,
          { cause: error },
        );
      }
      try {
        const info = await stat(lockDir);
        if (Date.now() - info.mtimeMs > staleMs) {
          await rm(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch (statError) {
        if (statError.code !== "ENOENT") throw statError;
      }
      await sleep(waitMs);
    }
  }
}

async function runElectronInstall(electronDir, spawnImpl = spawn) {
  const child = spawnImpl(process.execPath, [join(electronDir, "install.js")], {
    cwd: electronDir,
    stdio: "inherit",
  });
  await new Promise((resolveInstall, rejectInstall) => {
    child.once("error", rejectInstall);
    child.once("close", (status) => {
      if (status === 0) {
        resolveInstall();
      } else {
        rejectInstall(
          new Error(
            `electron install.js exited with status ${status ?? "unknown"}`,
          ),
        );
      }
    });
  });
}

export async function ensureElectron({
  root = appRoot,
  platform = process.platform,
  lockRoot,
  spawnImpl = spawn,
  log = console.log,
} = {}) {
  const require = createRequire(resolve(root, "package.json"));
  const packageJsonPath = require.resolve("electron/package.json");
  const electronDir = resolve(packageJsonPath, "..");
  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
  const installed = () =>
    electronRuntimeInstalled({
      electronDir,
      platform,
      version: packageJson.version,
    });

  if (!installed()) {
    const release = await acquireElectronInstallLock(electronDir, { lockRoot });
    try {
      if (!installed()) await runElectronInstall(electronDir, spawnImpl);
      if (!installed()) {
        throw new Error("Electron runtime is incomplete after install");
      }
    } finally {
      await release();
    }
  }

  const executable = require("electron");
  log(`[pond] electron binary ok (${executable})`);
  return executable;
}

function fail(error) {
  console.error("[pond] electron binary install failed:", error);
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (import.meta.filename === invokedPath) {
  ensureElectron().catch(fail);
}
