import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import type { ApiOperationRequest } from "@pond/schema/api";
import type { JsonValue } from "@pond/schema/json";
import type { NativeRequest, NativeOperationRun } from "@pond/schema/native";
import log from "electron-log/main.js";
import { z } from "zod";
import type { AppNavigation } from "../../../../shared/app-navigation";
import { appExecutable, appIsPackaged } from "../../../app-paths";
import { guiProcessEnv, openAppInstance } from "../../../lib/open-app-instance";
import type { SpawnOpenProcess } from "../../../lib/open-app-instance";
import { isNativeHostClosed, requestNative } from "../../../native/client";
import { nativeSocketPath } from "../../../native/paths";

const LAUNCH_TIMEOUT_MS = 20_000;
const RETRY_MS = 500;
const REQUEST_TIMEOUT_MS = 10_000;
const OPERATION_TIMEOUT_MS = 120_000;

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

/** An operation's answer from the running app, or why it couldn't give one. */
export type PondReply =
  | { ok: true; data: JsonValue }
  | { error: string; reason?: string };

const OutcomeSchema = z.union([
  z.object({ ok: z.literal(true), data: z.json() }),
  z.object({ ok: z.literal(false), reason: z.string(), error: z.string() }),
]);

async function askPond(
  request: NativeRequest,
  timeoutMs: number,
): Promise<PondReply> {
  const reply = await requestNative(
    await nativeSocketPath(),
    request,
    timeoutMs,
  );
  if (!reply.ok) {
    return reply.error === "invalid" || reply.error === "operations_unavailable"
      ? {
          error:
            "This version of Pond can't run operations from here. Update Pond, then try again.",
        }
      : { error: `Pond couldn't run the operation (${reply.error}).` };
  }
  const outcome = OutcomeSchema.safeParse(reply.data);
  if (!outcome.success) return { error: "Pond sent an unreadable reply." };
  return outcome.data.ok
    ? { ok: true, data: outcome.data.data }
    : { error: outcome.data.error, reason: outcome.data.reason };
}

/** Like navigation, operations run in the app: it holds the Library, its Undo history and its windows. */
async function operation(
  request: NativeRequest,
  timeoutMs: number,
): Promise<PondReply> {
  let launched = false;
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
  for (;;) {
    try {
      return await askPond(request, timeoutMs);
    } catch (error) {
      if (!isNativeHostClosed(error)) {
        if (request.type === "operations.run") {
          log.warn("[pond mcp] an operation didn't finish", error);
          return {
            error:
              "Pond didn't answer in time. The change may still be running, so check the Library before you run it again.",
            reason: "unknown_outcome",
          };
        }
        return { error: "Pond didn't answer. Try again in a moment." };
      }
    }
    if (!launched) {
      if (!launchPond()) {
        return { error: "Pond isn't open. Open Pond, then try again." };
      }
      launched = true;
    }
    if (Date.now() >= deadline) {
      return { error: "Pond didn't open in time. Open Pond, then try again." };
    }
    await sleep(RETRY_MS);
  }
}

export function pondOperations(): Promise<PondReply> {
  return operation({ type: "operations.list" }, REQUEST_TIMEOUT_MS);
}

export function previewPondOperation(
  request: ApiOperationRequest,
): Promise<PondReply> {
  return operation({ type: "operations.preview", request }, REQUEST_TIMEOUT_MS);
}

export function runPondOperation(
  request: NativeOperationRun,
): Promise<PondReply> {
  return operation({ type: "operations.run", request }, OPERATION_TIMEOUT_MS);
}
