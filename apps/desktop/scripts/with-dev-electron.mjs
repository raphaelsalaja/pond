#!/usr/bin/env node

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { devElectronDist } from "./prepare-dev-electron.mjs";

const appRoot = resolve(import.meta.dirname, "..");

export function devElectronEnv({
  root = appRoot,
  platform = process.platform,
  env = process.env,
  home,
  cacheRoot,
  exists = existsSync,
} = {}) {
  if (platform !== "darwin" || env.ELECTRON_OVERRIDE_DIST_PATH) return env;
  let dist;
  try {
    dist = devElectronDist({ root, platform, env, home, cacheRoot });
  } catch {
    return env;
  }
  if (!dist || !exists(resolve(dist, "Electron.app"))) return env;
  return { ...env, ELECTRON_OVERRIDE_DIST_PATH: dist };
}

function forwardSignal(child, signal) {
  if (!child.killed) child.kill(signal);
}

export function runWithDevElectron(command, args, options = {}) {
  const env = devElectronEnv(options);
  const child = spawn(command, args, {
    cwd: options.cwd ?? process.cwd(),
    env,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  const forwardInterrupt = () => forwardSignal(child, "SIGINT");
  const forwardTermination = () => forwardSignal(child, "SIGTERM");
  process.on("SIGINT", forwardInterrupt);
  process.on("SIGTERM", forwardTermination);

  return new Promise((resolvePromise, reject) => {
    child.once("error", (error) => {
      process.off("SIGINT", forwardInterrupt);
      process.off("SIGTERM", forwardTermination);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      process.off("SIGINT", forwardInterrupt);
      process.off("SIGTERM", forwardTermination);
      resolvePromise(code ?? (signal === "SIGINT" ? 130 : 1));
    });
  });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error(
      "Usage: node scripts/with-dev-electron.mjs <command> [arguments...]",
    );
    process.exitCode = 2;
    return;
  }
  process.exitCode = await runWithDevElectron(command, args);
}

function fail(error) {
  console.error(error);
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (import.meta.filename === invokedPath) {
  main().catch(fail);
}
