#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const appRoot = resolve(import.meta.dirname, "..");

export const SETUP_STEPS = Object.freeze([
  {
    name: "Electron binary",
    script: "ensure-electron.mjs",
    required: true,
  },
  {
    name: "Electron native module rebuild",
    script: "rebuild-native.mjs",
    required: true,
  },
  {
    name: "application icon preparation",
    script: "prepare-app-icon.mjs",
    required: false,
  },
  {
    name: "icon preview preparation",
    script: "prepare-icon-previews.mjs",
    required: false,
  },
  {
    name: "Dock icon preparation",
    script: "prepare-dock-icons.mjs",
    required: false,
    // `pnpm build` writes these again, so CI installs that never package skip them.
    skipEnv: "POND_SKIP_DOCK_ICONS",
  },
  {
    name: "development Electron branding",
    script: "patch-electron-name.mjs",
    required: false,
  },
  {
    name: "replay viewer assets",
    script: "copy-replay-assets.mjs",
    required: true,
  },
  {
    name: "Mac ffmpeg and ffprobe binaries",
    script: "fetch-mac-ffmpeg.mjs",
    args: ["--dev"],
    // Network-dependent and only needed for video downloads in dev; packaging runs the full fetch in dist.
    required: false,
  },
  {
    name: "browser native host",
    script: "build-native-host.mjs",
    // Every release platform except macOS needs an extra toolchain (MSVC on
    // Windows, a C compiler on Linux), so install only warns. `dist:*` runs
    // the same script and fails there when the host cannot be built.
    required: process.platform === "darwin",
  },
]);

function runScript(step) {
  const result = spawnSync(
    process.execPath,
    [resolve(appRoot, "scripts", step.script), ...(step.args ?? [])],
    {
      cwd: appRoot,
      stdio: "inherit",
    },
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${step.script} exited with status ${result.status ?? "unknown"}`,
    );
  }
}

export function runSetup({
  steps = SETUP_STEPS,
  run = runScript,
  warn = console.warn,
  log = console.log,
  env = process.env,
} = {}) {
  for (const step of steps) {
    if (step.skipEnv && env[step.skipEnv] === "1") {
      log(`[pond] skipped ${step.name} (${step.skipEnv}=1)`);
      continue;
    }
    try {
      run(step);
    } catch (error) {
      if (step.required) {
        throw new Error(`[pond] required setup failed: ${step.name}`, {
          cause: error,
        });
      }
      warn(`[pond] optional setup skipped: ${step.name}: ${error.message}`);
    }
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (import.meta.filename === invokedPath) {
  try {
    runSetup();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
