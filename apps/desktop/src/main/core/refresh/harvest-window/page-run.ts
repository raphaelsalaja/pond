import type { Source } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import log from "electron-log/main.js";
import { markAtRisk } from "../../pipeline/rate-governor";
import { NAV_TIMEOUT_MS } from "./constants";
import {
  looksLikeAuthWall,
  looksLikeChallenge,
  navigateWithTimeout,
} from "./navigation";
import { PAGE_TIMED_OUT, runPageWalk } from "./page-walk";
import { leaseWindow } from "./pool";

export type PageRunResult =
  | { ok: true; value: JsonValue }
  | { ok: false; reason: "auth_required" | "timeout" | "unknown" };

/** Loads `url` in the Account's session and evaluates `expression` on it once. */
export async function runOnSourcePage(
  source: Source,
  url: string,
  expression: string,
  opts: { partition: string; timeoutMs?: number },
): Promise<PageRunResult> {
  const lease = await leaseWindow(source, { partition: opts.partition });
  try {
    if (!(await navigateWithTimeout(lease.win, url, NAV_TIMEOUT_MS))) {
      return { ok: false, reason: "timeout" };
    }
    const landed = lease.win.webContents.getURL();
    const challenge = looksLikeChallenge(landed);
    if (challenge) {
      markAtRisk(
        source,
        challenge.kind,
        `page run landed on ${challenge.kind}`,
      );
      return { ok: false, reason: "auth_required" };
    }
    if (looksLikeAuthWall(landed)) {
      return { ok: false, reason: "auth_required" };
    }
    const value = await runPageWalk(
      lease.win,
      source,
      expression,
      opts.timeoutMs ?? 30_000,
    );
    if (value === PAGE_TIMED_OUT) {
      return { ok: false, reason: "timeout" };
    }
    return { ok: true, value };
  } catch (error) {
    log.warn("[pond page-run]", source, "unexpected error", error);
    return { ok: false, reason: "unknown" };
  } finally {
    lease.release();
  }
}
