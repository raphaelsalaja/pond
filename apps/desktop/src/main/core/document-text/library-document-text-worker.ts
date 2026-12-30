import { join } from "node:path";
import log from "electron-log/main.js";
import { labelWork } from "../../lib/main-thread-work";
import { saveDirIn } from "../../paths";
import type { OpenLibrary } from "../open-library";
import { deleteOrphanDocumentText } from "./document-text";
import { runDocumentTextBatch } from "./document-text-batch";
import type { DocumentTextBatchDeps } from "./document-text-batch";

const PAUSE_POLL_MS = 5000;
const BATCH_GAP_MS = 250;
const KICK_DELAY_MS = 2000;

export interface LibraryDocumentTextDeps {
  /** The Library this worker reads documents in, for as long as it runs. */
  library: {
    db: Pick<OpenLibrary["db"], "$raw">;
    paths: Pick<OpenLibrary["paths"], "libraryRoot">;
  };
  extract: DocumentTextBatchDeps["extract"];
  /** Called after a Save gains new text, so its text embedding can be made again. */
  onText(saveId: string): Promise<void>;
  /** Whether the computer is busy, hot or on battery, so the work should wait. */
  paused(): boolean;
}

export interface LibraryDocumentTextWorker {
  /** A Save's files may have changed: wake, read what is new, and go back to sleep. */
  kick(): void;
  /** Runs one batch now. The worker also runs them itself, on a timer. */
  run(): Promise<void>;
  /** Ends the worker. A batch under way stops at its next file and writes nothing more. */
  stop(): void;
}

/**
 * Reads the text of one Library's documents in the background. What it remembers between
 * batches is its own, and a batch reads the files of the Library whose index it writes,
 * whichever Library the window shows by then.
 */
export function createLibraryDocumentTextWorker(
  deps: LibraryDocumentTextDeps,
): LibraryDocumentTextWorker {
  const sqlite = deps.library.db.$raw;
  const root = deps.library.paths.libraryRoot;
  let stopped = false;
  let running = false;
  let rerun = false;
  let swept = false;
  let timer: NodeJS.Timeout | null = null;

  function schedule(delay: number): void {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void labelWork("document text", run);
    }, delay);
    timer.unref?.();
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
      const result = await runDocumentTextBatch(sqlite, {
        resolvePath: (saveId, path) => join(saveDirIn(root, saveId), path),
        extract: deps.extract,
        /** A stopped worker's Library may be closed, and another may be open in its place. */
        onText: async (saveId) => {
          if (!stopped) await deps.onText(saveId);
        },
        shouldStop: () => stopped || deps.paused(),
        closing: () => stopped,
      });
      if (stopped) return;
      if (result.state === "idle") {
        if (!swept) {
          swept = true;
          deleteOrphanDocumentText(sqlite);
        }
        return;
      }
      schedule(result.state === "stopped" ? PAUSE_POLL_MS : BATCH_GAP_MS);
    } catch (error) {
      if (stopped) return;
      log.warn("[pond document text] batch failed", error);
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
