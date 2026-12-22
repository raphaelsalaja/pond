import type { Source } from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import { AuthRequiredError, SourceBusyError } from "./extractors/errors";
import { acquire, report } from "./rate-governor";

/** Outlasts the per-minute window, so only a cooldown, a pause, or a spent budget ends a list walk early. */
export const TURN_WAIT_MS = 90_000;
/** Shared by one Save's requests, so waiting leaves time to send them before the harvest watchdog. */
const SAVE_WAIT_MS = 30_000;

/** Sends one request, or answers for the Source when it isn't safe to send. */
export type RequestPace = (send: () => Promise<Response>) => Promise<Response>;

/** One request outside a signed-in session, so tests can answer for the network. */
export type PublicFetch = (url: string, init: RequestInit) => Promise<Response>;

/** For requests that connect an Account. */
export const unpaced: RequestPace = (send) => send();

/** Null once the governor admits a request; otherwise why it can't go out now. */
export async function refusedTurn(
  source: Source,
  signal?: AbortSignal,
  maxWaitMs = TURN_WAIT_MS,
): Promise<"auth_required" | "rate_limited" | null> {
  try {
    await acquire(source, { maxWaitMs, signal });
    return null;
  } catch (error) {
    return error instanceof AuthRequiredError
      ? "auth_required"
      : "rate_limited";
  }
}

async function sendAndReport(
  source: Source,
  send: () => Promise<Response>,
): Promise<Response> {
  const res = await send();
  report(source, { ok: res.ok, status: res.status, headers: res.headers });
  return res;
}

/** Every request a list sync sends outside a harvest window goes through this; `runPageWalk` paces the ones sent inside. */
export function governed(source: Source, signal?: AbortSignal): RequestPace {
  return async (send) => {
    const refused = await refusedTurn(source, signal);
    if (refused) {
      return new Response(null, {
        status: refused === "auth_required" ? 401 : 429,
      });
    }
    return sendAndReport(source, send);
  };
}

/**
 * Reads one Save from a Source's API. A refused turn or a 429 throws, whatever the reader made of it,
 * so the task waits in the queue and the Save never looks deleted.
 */
export async function governedSave<T>(
  source: Source,
  signal: AbortSignal | undefined,
  read: (pace: RequestPace) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + SAVE_WAIT_MS;
  let busy = false;
  const result = await read(async (send) => {
    busy ||=
      (await refusedTurn(source, signal, deadline - Date.now())) !== null;
    if (busy) return new Response(null, { status: 429 });
    const res = await sendAndReport(source, send);
    busy = res.status === 429;
    return res;
  });
  if (busy) {
    throw new SourceBusyError(
      undefined,
      `Waiting to ask ${sourceLabel(source)} again`,
    );
  }
  return result;
}
