import log from "electron-log/main.js";
import { takeWork, trackAsyncWork } from "./lib/main-thread-work";

export type StartupMark =
  | "modules-loaded"
  | "app-ready"
  | "window-created"
  | "index-open"
  | "window-shown"
  | "renderer-ready"
  | "tray-shown";

const marks: Partial<Record<StartupMark, number>> = {};
let logged = false;

/** Node's `performance.now()` counts from process start, so each mark reads as time-to-X. */
export function markStartup(mark: StartupMark): void {
  if (marks[mark] !== undefined) return;
  const ms = Math.round(performance.now());
  marks[mark] = ms;
  /** A mark that lands after the summary line gets a line of its own. */
  if (logged) {
    log.info("[pond startup] ms since process start", { [mark]: ms });
  }
}

export function logStartupTiming(): void {
  if (logged) return;
  logged = true;
  log.info("[pond startup] ms since process start", marks);
}

const STALL_PROBE_MS = 100;
const STALL_REPORT_MS = 200;
/** Larger gaps are system sleep, not a blocked thread. */
const STALL_IGNORE_MS = 60_000;
/** Labels that ran for less than this did not cause a stall. */
const STALL_WORK_MS = 10;

function stallWork(): Record<string, number> | null {
  const ran = [...takeWork()]
    .filter(([, ms]) => ms >= STALL_WORK_MS)
    .sort(([, a], [, b]) => b - a)
    .map(([label, ms]) => [label, Math.round(ms)] as const);
  return ran.length > 0 ? Object.fromEntries(ran) : null;
}

/** SQLite and IPC share the main thread, so any stall here freezes every window. */
export function watchMainThreadStalls(
  logger: Pick<typeof log, "warn"> = log,
): () => void {
  const stopTracking = trackAsyncWork();
  takeWork();
  let expected = performance.now() + STALL_PROBE_MS;
  const timer = setInterval(() => {
    const now = performance.now();
    const stall = now - expected;
    expected = now + STALL_PROBE_MS;
    if (stall >= STALL_REPORT_MS && stall < STALL_IGNORE_MS) {
      const work = stallWork();
      logger.warn("[pond perf] main thread blocked", {
        ms: Math.round(stall),
        ...(work && { work }),
      });
    } else {
      takeWork();
    }
  }, STALL_PROBE_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    stopTracking();
  };
}
