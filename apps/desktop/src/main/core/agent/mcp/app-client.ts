import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import log from "electron-log/main.js";
import type { AppNavigation } from "../../../../shared/app-navigation";
import { appExecutable, appIsPackaged } from "../../../app-paths";
import { guiProcessEnv, openAppInstance } from "../../../lib/open-app-instance";
import type { SpawnOpenProcess } from "../../../lib/open-app-instance";
import { isNativeHostClosed, requestNative } from "../../../native/client";
import { nativeSocketPath } from "../../../native/paths";

const LAUNCH_TIMEOUT_MS = 20_000;
const RETRY_MS = 500;
const REQUEST_TIMEOUT_MS = 10_000;

type NavigateResult = { ok: true } | { error: string };

class PondClosed extends Error {
  constructor() {
    super();
    this.name = "PondClosed";
  }
}

function isPondClosed(value: unknown): value is PondClosed {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    value.name === "PondClosed"
  );
}

/** Pond's native socket only accepts this user's processes, so the MCP server needs no API token. */
async function send(target: AppNavigation): Promise<NavigateResult> {
  try {
    const reply = await requestNative(
      await nativeSocketPath(),
      { type: "app.navigate", target },
      REQUEST_TIMEOUT_MS,
    );
    if (reply.ok) return { ok: true };
    return {
      error:
        reply.error === "invalid" || reply.error === "navigate_unavailable"
          ? "This version of Pond can't be moved from here. Update Pond, then try again."
          : `Pond couldn't move its window (${reply.error}).`,
    };
  } catch (error) {
    if (isNativeHostClosed(error)) {
      throw new PondClosed();
    }
    throw error;
  }
}

export interface LaunchPondOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  isPackaged?: boolean;
  execPath?: string;
  spawnProcess?: SpawnOpenProcess;
  onError?: (error: Error) => void;
}

export function launchPond({
  platform = process.platform,
  env = process.env,
  isPackaged = appIsPackaged(),
  execPath = appExecutable(),
  spawnProcess = spawn,
  onError = (error) => log.error("[pond mcp] could not open Pond", error),
}: LaunchPondOptions = {}): boolean {
  /** A launched copy wouldn't inherit the sandbox, so it would open the real Library instead. */
  if (!isPackaged || env.POND_SANDBOX) return false;
  if (platform === "darwin") {
    openAppInstance({ execPath, env, spawnProcess, onError });
    return true;
  }
  const child = spawnProcess(execPath, [], {
    detached: true,
    stdio: "ignore",
    env: guiProcessEnv(env),
  });
  child.once("error", onError);
  child.unref();
  return true;
}

/** The MCP process has no window, so it asks the running app to move its own. */
export async function navigatePond(
  target: AppNavigation,
): Promise<NavigateResult> {
  try {
    return await send(target);
  } catch (error) {
    if (!isPondClosed(error)) {
      throw error;
    }
  }
  if (!launchPond()) {
    return { error: "Pond isn't open. Open Pond, then try again." };
  }
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(RETRY_MS);
    try {
      return await send(target);
    } catch (error) {
      if (!isPondClosed(error)) {
        throw error;
      }
    }
  }
  return { error: "Pond didn't open in time. Open Pond, then try again." };
}
