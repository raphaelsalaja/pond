#!/usr/bin/env node

/**
 * Runs a script under Electron's Node runtime so native modules built for the
 * Electron ABI load. A wrapper because `VAR=1 command` is not portable to cmd.exe.
 */

import { spawn } from "node:child_process";
import { createRequire } from "node:module";

export function electronNodeInvocation(electronPath, args, env = process.env) {
  return {
    command: electronPath,
    args,
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
  };
}

/** Passes a cancelled run on to the child, which otherwise keeps going without a parent. */
export function exitCodeOf(child, source = process) {
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const forward = (signal) => child.kill(signal);
  for (const signal of signals) source.on(signal, forward);
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  }).finally(() => {
    for (const signal of signals) source.off(signal, forward);
  });
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.filename === invokedPath) {
  const electronPath = createRequire(import.meta.url)("electron");
  const { command, args, env } = electronNodeInvocation(
    electronPath,
    process.argv.slice(2),
  );
  process.exitCode = await exitCodeOf(
    spawn(command, args, { env, stdio: "inherit" }),
  );
}
