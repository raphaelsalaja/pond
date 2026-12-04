import type { Source } from "@pond/schema/db";
import { AuthRequiredError } from "./extractors/errors";
import { acquire, report } from "./rate-governor";

/** Outlasts the per-minute window, so only a cooldown, a pause, or a spent budget ends a list walk early. */
const TURN_WAIT_MS = 90_000;

/** Sends one request, or answers for the Source when it isn't safe to send. */
export type RequestPace = (send: () => Promise<Response>) => Promise<Response>;

/** For requests a list sync doesn't make. */
export const unpaced: RequestPace = (send) => send();

/** Null once the governor admits a request; otherwise why it can't go out now. */
export async function refusedTurn(
  source: Source,
  signal?: AbortSignal,
): Promise<"auth_required" | "rate_limited" | null> {
  try {
    await acquire(source, { maxWaitMs: TURN_WAIT_MS, signal });
    return null;
  } catch (error) {
    return error instanceof AuthRequiredError
      ? "auth_required"
      : "rate_limited";
  }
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
    const res = await send();
    report(source, { ok: res.ok, status: res.status, headers: res.headers });
    return res;
  };
}
