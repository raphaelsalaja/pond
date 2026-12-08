import type Database from "better-sqlite3";
import { powerMonitor } from "electron";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { labelWork } from "../../lib/main-thread-work";
import { saveFile } from "../../paths";
import { mediaWarmPauseReason } from "../media-warm/policy";
import type { ThermalState } from "../media-warm/policy";
import { QueueWorkerPdfTextResultSchema } from "../pipeline/worker-contract";
import { runQueueWorkerJob } from "../pipeline/worker-host";
import { deleteOrphanDocumentText } from "./document-text";
import { runDocumentTextBatch } from "./document-text-batch";
import type { PdfTextResult } from "./pdf-text";

const PAUSE_POLL_MS = 5000;
const BATCH_GAP_MS = 250;
const KICK_DELAY_MS = 2000;

let started = false;
let running = false;
let rerun = false;
let swept = false;
let timer: NodeJS.Timeout | null = null;

function schedule(delay: number): void {
  if (!started || timer) return;
  timer = setTimeout(() => {
    timer = null;
    void labelWork("document text", tick);
  }, delay);
  timer.unref?.();
}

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

function ingestRunning(sqlite: Database.Database): boolean {
  return (
    sqlite
      .prepare("SELECT 1 FROM tasks WHERE status = 'running' LIMIT 1")
      .get() !== undefined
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
async function reembed(saveId: string): Promise<void> {
  const db = await getDb();
  const embedded = db.$raw
    .prepare("SELECT 1 FROM saves WHERE id = ? AND embedding_model IS NOT NULL")
    .get(saveId);
  if (!embedded) return;
  const { persistSave } = await import("../persist-save");
  await persistSave(
    saveId,
    { embeddingModel: null },
    { actorReason: "document-text" },
  );
}

async function tick(): Promise<void> {
  if (!started) return;
  if (running) {
    rerun = true;
    return;
  }
  running = true;
  rerun = false;
  try {
    const db = await getDb();
    const sqlite = db.$raw;
    if (paused() || ingestRunning(sqlite)) {
      schedule(PAUSE_POLL_MS);
      return;
    }
    const result = await runDocumentTextBatch(sqlite, {
      resolvePath: saveFile,
      extract,
      onText: reembed,
      shouldStop: () => !started || paused(),
      closing: () => !started,
    });
    if (result.state === "idle") {
      if (!swept) {
        swept = true;
        deleteOrphanDocumentText(sqlite);
      }
      return;
    }
    schedule(result.state === "stopped" ? PAUSE_POLL_MS : BATCH_GAP_MS);
  } catch (error) {
    log.warn("[pond document text] batch failed", error);
    schedule(PAUSE_POLL_MS);
  } finally {
    running = false;
    if (rerun) schedule(BATCH_GAP_MS);
  }
}

/** Called when a Save's files may have changed; the worker wakes, reads what is new, and goes back to sleep. */
export function kickDocumentTextWorker(): void {
  swept = false;
  schedule(KICK_DELAY_MS);
}

export function startDocumentTextWorker(): void {
  if (started) return;
  started = true;
  powerMonitor.on("on-ac", kickDocumentTextWorker);
  powerMonitor.on("resume", kickDocumentTextWorker);
  schedule(KICK_DELAY_MS);
}

export function stopDocumentTextWorker(): void {
  started = false;
  if (timer) clearTimeout(timer);
  timer = null;
  powerMonitor.off("on-ac", kickDocumentTextWorker);
  powerMonitor.off("resume", kickDocumentTextWorker);
}
