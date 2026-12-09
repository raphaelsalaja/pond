import type { NativeRequest, NativeResponse } from "@pond/schema/native";
import log from "electron-log/main.js";
import { requestNative, isNativeHostClosed } from "../../../native/client";
import { nativeSocketPath } from "../../../native/paths";
import { rememberForAgent } from "../../memory/active-memory";
import { RememberResultSchema } from "../../memory/memory-writer";
import type { RememberInput, RememberResult } from "../../memory/memory-writer";

const REQUEST_TIMEOUT_MS = 15_000;

/** Replies from a Pond too old to write memory for a `Pond --mcp` server. */
const UNSUPPORTED = new Set(["invalid", "memory_unavailable"]);

export interface MemoryRoute {
  /** Sends one request to the running app; throws `NativeHostClosed` when it isn't running. */
  send: (request: NativeRequest) => Promise<NativeResponse>;
  /** Writes the files in this process, for when no app is running to do it. */
  local: (input: RememberInput) => Promise<RememberResult>;
}

const live: MemoryRoute = {
  send: async (request) =>
    requestNative(await nativeSocketPath(), request, REQUEST_TIMEOUT_MS),
  local: (input) => rememberForAgent(input, { embed: false }),
};

export type Remembered = RememberResult & { via?: "pond" | "files" };

/**
 * Writes memory from a `Pond --mcp` server. While Pond runs, it does the
 * write, so the open Library has one writer and one text model. While Pond
 * is closed, this process writes the files itself under the shared lock, and
 * Pond reads them into its index and embeds them on its next launch.
 */
export async function rememberThroughPond(
  input: RememberInput,
  route: MemoryRoute = live,
): Promise<Remembered> {
  let reply: NativeResponse;
  try {
    reply = await route.send({ type: "memory.remember", input });
  } catch (cause) {
    if (!isNativeHostClosed(cause)) {
      log.warn("[pond mcp] Pond didn't take a memory write", cause);
      return {
        ok: false,
        error: "Pond didn't answer. Try again in a moment.",
      };
    }
    return { ...(await route.local(input)), via: "files" };
  }
  if (!reply.ok) {
    if (UNSUPPORTED.has(reply.error)) {
      return { ...(await route.local(input)), via: "files" };
    }
    return { ok: false, error: `Pond couldn't write memory (${reply.error}).` };
  }
  const result = RememberResultSchema.safeParse(reply.data);
  if (!result.success) {
    return { ok: false, error: "Pond sent an unreadable reply." };
  }
  return { ...result.data, via: "pond" };
}
