import { setTimeout as sleep } from "node:timers/promises";
import type { Source } from "@pond/schema/db";
import { isJsonValue } from "@pond/schema/json";
import type { JsonValue } from "@pond/schema/json";
import type { BrowserWindow } from "electron";
import { z } from "zod";
import { report } from "../../pipeline/rate-governor";
import { refusedTurn } from "../../pipeline/request-pace";
import { HELD_HEADER } from "./constants";

export const PAGE_TIMED_OUT = "__pond_page_timeout__";

const StepSchema = z.object({
  /** The response to the request the last turn admitted. */
  sent: z
    .object({
      ok: z.boolean(),
      status: z.number(),
      headers: z.record(z.string(), z.string()),
    })
    .nullable(),
  done: z.boolean(),
  value: z.unknown().optional(),
});

/**
 * Shadows `fetch` for the expression alone, so the site's own requests stay untouched.
 * Each call settles the step main is waiting on, then holds until main answers with `__pondTurn`,
 * so a walk must send one request at a time.
 */
function pacedExpression(expression: string): string {
  return `(() => {
    let sent = null;
    let settle;
    let admit;
    const nextStep = () => new Promise((resolve) => { settle = resolve; });
    const endStep = (step) => {
      const last = sent;
      sent = null;
      settle({ sent: last, ...step });
    };
    const fetch = async (...request) => {
      const refused = await new Promise((resolve) => {
        admit = resolve;
        endStep({ done: false });
      });
      if (refused) {
        return new Response(null, {
          status: refused,
          headers: { "${HELD_HEADER}": "1" },
        });
      }
      const res = await globalThis.fetch(...request);
      sent = {
        ok: res.ok,
        status: res.status,
        headers: Object.fromEntries(res.headers ?? []),
      };
      return res;
    };
    globalThis.__pondTurn = (refused) => {
      const step = nextStep();
      admit(refused);
      return step;
    };
    const first = nextStep();
    Promise.resolve(${expression}).then(
      (value) => endStep({ done: true, value }),
      (error) => settle(Promise.reject(error)),
    );
    return first;
  })()`;
}

/**
 * Evaluates `expression` on the page and takes a governor permit for every request it sends.
 * `timeoutMs` limits the page's own work between requests; waiting for a permit doesn't count.
 */
export async function runPageWalk(
  win: BrowserWindow,
  source: Source,
  expression: string,
  timeoutMs: number,
): Promise<JsonValue> {
  let refused: Awaited<ReturnType<typeof refusedTurn>> = null;
  let next = pacedExpression(expression);
  for (;;) {
    const timer = new AbortController();
    const raw: unknown = await Promise.race([
      win.webContents.executeJavaScript(next, true),
      sleep(timeoutMs, PAGE_TIMED_OUT, { signal: timer.signal }),
    ]).finally(() => timer.abort());
    if (raw === PAGE_TIMED_OUT) return PAGE_TIMED_OUT;
    const step = StepSchema.parse(raw);
    if (step.sent) report(source, step.sent);
    if (step.done) return isJsonValue(step.value) ? step.value : null;
    /** One refusal ends the walk, so a page that tries another endpoint doesn't wait again. */
    refused ??= await refusedTurn(source);
    const status = refused && (refused === "auth_required" ? 401 : 429);
    next = `globalThis.__pondTurn(${status})`;
  }
}
