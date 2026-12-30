import { join } from "node:path";
import log from "electron-log/main.js";
import { labelWork } from "../../lib/main-thread-work";
import { saveDirIn } from "../../paths";
import type { OpenLibrary } from "../open-library";
import { runFingerprintBatch } from "./fingerprint-batch";
import type { FingerprintBatchDeps } from "./fingerprint-batch";
import { deleteOrphanFingerprints, startSweep } from "./fingerprints";

const PAUSE_POLL_MS = 5000;
const BATCH_GAP_MS = 250;
const KICK_DELAY_MS = 2000;
/** Between searches that found nothing yet, long enough for queued clicks and queries to run. */
const SEARCH_GAP_MS = 30;
const GAP_AFTER = {
  classified: BATCH_GAP_MS,
  fingerprinted: BATCH_GAP_MS,
  searching: SEARCH_GAP_MS,
  stopped: PAUSE_POLL_MS,
};

export interface LibraryFingerprintDeps {
  /** The Library this worker fingerprints, for as long as it runs. */
  library: {
    db: Pick<OpenLibrary["db"], "$raw">;
    paths: Pick<OpenLibrary["paths"], "libraryRoot">;
  };
  compute: FingerprintBatchDeps["compute"];
  /** Whether the computer is busy, hot or on battery, so the work should wait. */
  paused(): boolean;
}

export interface LibraryFingerprintWorker {
  /** A Save's files may have changed: wake, drain what is new, and go back to sleep. */
  kick(): void;
  /** Runs one batch now. The worker also runs them itself, on a timer. */
  run(): Promise<void>;
  /** Ends the worker. A batch under way stops at its next file and writes nothing more. */
  stop(): void;
}

/**
 * Fingerprints one Library's files in the background. Everything it remembers between
 * batches is its own, so two Libraries never share a sweep, and a batch reads the files
 * of the Library whose index it writes, whichever Library the window shows by then.
 */
export function createLibraryFingerprintWorker(
  deps: LibraryFingerprintDeps,
): LibraryFingerprintWorker {
  const sqlite = deps.library.db.$raw;
  const root = deps.library.paths.libraryRoot;
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  let swept = false;
  let sweep = startSweep();
  /** Files changed behind the current sweep, so another one follows it. */
  let stale = false;
  let rerun = false;

  function schedule(delay: number): void {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void labelWork("fingerprints", run);
    }, delay);
    timer.unref?.();
  }

  function markStale(): void {
    if (sweep.algorithm > 0 || sweep.after !== "") stale = true;
  }

  function ingestRunning(): boolean {
    return (
      sqlite
        .prepare("SELECT 1 FROM tasks WHERE status = 'running' LIMIT 1")
        .get() !== undefined
    );
  }

  async function run(): Promise<void> {
    if (stopped) return;
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    rerun = false;
    try {
      if (deps.paused() || ingestRunning()) {
        schedule(PAUSE_POLL_MS);
        return;
      }
      const result = await runFingerprintBatch(sqlite, {
        resolvePath: (saveId, path) => join(saveDirIn(root, saveId), path),
        compute: deps.compute,
        shouldStop: () => stopped || deps.paused(),
        closing: () => stopped,
        sweep,
      });
      /** The Library's index may be closed by now. */
      if (stopped) return;
      if (result.state === "classified") markStale();
      if (result.state === "idle") {
        sweep = startSweep();
        if (stale) {
          stale = false;
          schedule(BATCH_GAP_MS);
          return;
        }
        if (!swept) {
          swept = true;
          deleteOrphanFingerprints(sqlite);
        }
        return;
      }
      schedule(GAP_AFTER[result.state]);
    } catch (error) {
      if (stopped) return;
      log.warn("[pond duplicates] fingerprint batch failed", error);
      schedule(PAUSE_POLL_MS);
    } finally {
      running = false;
      if (rerun) schedule(BATCH_GAP_MS);
    }
  }

  schedule(KICK_DELAY_MS);
  return {
    kick() {
      swept = false;
      markStale();
      schedule(KICK_DELAY_MS);
    },
    run,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
