import { powerMonitor } from "electron";
import log from "electron-log/main.js";
import { mediaWarmPauseReason } from "../media-warm/policy";
import type { ThermalState } from "../media-warm/policy";
import { currentLibrary, inKeptLibrary } from "../open-library";
import type { OpenLibrary } from "../open-library";
import { QueueWorkerPdfTextResultSchema } from "../pipeline/worker-contract";
import { runQueueWorkerJob } from "../pipeline/worker-host";
import { createLibraryDocumentTextWorker } from "./library-document-text-worker";
import type { LibraryDocumentTextWorker } from "./library-document-text-worker";
import type { PdfTextResult } from "./pdf-text";

/** The open Library's worker. Each Library that is open gets its own. */
let worker: LibraryDocumentTextWorker | null = null;
let started = false;
/** Counts starts, so one that was stopped while its Library opened makes no worker. */
let generation = 0;

/** Same gate as fingerprints: never on battery, never while hot, and only once the user has been idle for a moment. */
function paused(): boolean {
  const thermal: ThermalState =
    process.platform === "darwin"
      ? powerMonitor.getCurrentThermalState()
      : "unknown";
  return (
    mediaWarmPauseReason({
      idleSeconds: powerMonitor.getSystemIdleTime(),
      onBattery: powerMonitor.isOnBatteryPower(),
      thermal,
      manual: false,
    }) !== null
  );
}

/** pdf.js runs in the queue worker process, so a large or broken PDF never holds the main process. */
async function extract(path: string): Promise<PdfTextResult> {
  const result = await runQueueWorkerJob({
    operation: "pdf_text",
    sourcePath: path,
    /** No task owns document text, so there is no lease to fence. */
    leaseToken: "document-text",
    cancellationFence: 0,
  });
  const { status, text } = QueueWorkerPdfTextResultSchema.parse(result);
  return { status, text };
}

/** A Save's text embedding includes the start of its document text, so new text means a new embedding. */
async function reembed(library: OpenLibrary, saveId: string): Promise<void> {
  const embedded = library.db.$raw
    .prepare("SELECT 1 FROM saves WHERE id = ? AND embedding_model IS NOT NULL")
    .get(saveId);
  if (!embedded) return;
  /** Writes to the open Library, which is this worker's for as long as it isn't stopped. */
  const { persistSave } = await import("../persist-save");
  await persistSave(
    saveId,
    { embeddingModel: null },
    { actorReason: "document-text" },
  );
}

/** Called when a Save's files may have changed; the worker wakes, reads what is new, and goes back to sleep. */
export function kickDocumentTextWorker(): void {
  worker?.kick();
}

async function start(): Promise<void> {
  const current = generation;
  /** The Library is read once, here: the worker stays with it until it is stopped. */
  const library = await currentLibrary();
  if (current !== generation) return;
  worker = createLibraryDocumentTextWorker({
    library,
    extract,
    /** A batch woken by the computer waking starts in no Library, and the edit needs this one. */
    onText: (saveId) => inKeptLibrary(library, () => reembed(library, saveId)),
    paused,
  });
}

export function startDocumentTextWorker(): void {
  if (started) return;
  started = true;
  powerMonitor.on("on-ac", kickDocumentTextWorker);
  powerMonitor.on("resume", kickDocumentTextWorker);
  void start().catch((cause: unknown) =>
    log.warn("[pond document text] worker failed to start", cause),
  );
}

export function stopDocumentTextWorker(): void {
  started = false;
  generation += 1;
  worker?.stop();
  worker = null;
  powerMonitor.off("on-ac", kickDocumentTextWorker);
  powerMonitor.off("resume", kickDocumentTextWorker);
}
