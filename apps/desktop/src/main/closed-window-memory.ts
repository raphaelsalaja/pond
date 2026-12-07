import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

/** Long enough that closing and reopening the Library window doesn't pay for a collection. */
export const CLOSED_WINDOW_RELEASE_MS = 10_000;

export interface ClosedWindowMemoryDeps {
  /** Each step frees one cache; a failing step doesn't stop the rest. */
  release: Array<() => void>;
  warn?: (message: string) => void;
  delayMs?: number;
  schedule?: (run: () => void, ms: number) => () => void;
}

function scheduleTimer(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

/**
 * Frees what the Library window left behind in the main process once it has closed and stayed closed.
 * Serving the window grows the main heap and SQLite's page caches, and nothing shrinks them while Pond idles without one.
 */
export function createClosedWindowMemory(deps: ClosedWindowMemoryDeps) {
  const schedule = deps.schedule ?? scheduleTimer;
  const delayMs = deps.delayMs ?? CLOSED_WINDOW_RELEASE_MS;
  let cancel: (() => void) | null = null;
  let stopped = false;

  function disarm(): void {
    cancel?.();
    cancel = null;
  }

  function release(): void {
    cancel = null;
    if (stopped) return;
    for (const step of deps.release) {
      try {
        step();
      } catch (error) {
        deps.warn?.(error instanceof Error ? error.message : String(error));
      }
    }
  }

  return {
    closed(): void {
      if (stopped) return;
      disarm();
      cancel = schedule(release, delayMs);
    },
    opened(): void {
      disarm();
    },
    stop(): void {
      stopped = true;
      disarm();
    },
  };
}

/**
 * Electron's main process gets no idle notifications, so V8 never runs its memory reducer there and the heap keeps
 * its peak size. A full collection shrinks it. The flag only exposes `gc` to contexts created after it is set.
 */
export function collectGarbage(): void {
  setFlagsFromString("--expose-gc");
  runInNewContext("gc()");
}
