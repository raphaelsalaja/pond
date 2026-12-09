import { stat } from "node:fs/promises";
import type Database from "better-sqlite3";
import { nextDocumentTextJobs, recordDocumentText } from "./document-text";
import type { DocumentTextJob, DocumentTextStatus } from "./document-text";
import type { PdfTextResult } from "./pdf-text";

const DOCUMENT_TEXT_BATCH_SIZE = 10;

export interface DocumentTextBatchDeps {
  resolvePath: (saveId: string, path: string) => string;
  extract: (path: string) => Promise<PdfTextResult>;
  /** Called after a Save gains new text, so its text embedding can be made again. */
  onText?: (saveId: string) => Promise<void>;
  /** Checked between files so a long batch yields as soon as the machine gets busy. */
  shouldStop?: () => boolean;
  /** Quitting or switching Libraries ends the worker mid-file. That is not a failed attempt. */
  closing?: () => boolean;
  now?: () => number;
}

export type DocumentTextBatchResult =
  | { state: "extracted"; count: number }
  | { state: "stopped"; count: number }
  | { state: "idle" };

async function fileSize(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}

async function runJob(
  sqlite: Database.Database,
  job: DocumentTextJob,
  deps: DocumentTextBatchDeps,
): Promise<void> {
  const record = (
    status: DocumentTextStatus,
    extra: { body?: string; error?: string } = {},
  ) =>
    recordDocumentText(sqlite, {
      saveId: job.saveId,
      source: job.source,
      status,
      body: extra.body,
      error: extra.error?.slice(0, 500),
      now: deps.now?.() ?? Date.now(),
    });
  const path = deps.resolvePath(job.saveId, job.path);
  const size = await fileSize(path);
  if (size === null) {
    record("missing", { error: "File not found" });
    return;
  }
  if (job.size > 0 && size !== job.size) {
    record("missing", { error: "File changed on disk" });
    return;
  }
  let result: PdfTextResult;
  try {
    result = await deps.extract(path);
  } catch (error) {
    if (deps.closing?.()) return;
    record("failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  record(result.status, { body: result.text });
  if (result.status === "ok") await deps.onText?.(job.saveId);
}

/** One unit of background work: read the text of a bounded batch of PDFs, one file at a time. */
export async function runDocumentTextBatch(
  sqlite: Database.Database,
  deps: DocumentTextBatchDeps,
  limit = DOCUMENT_TEXT_BATCH_SIZE,
): Promise<DocumentTextBatchResult> {
  const jobs = nextDocumentTextJobs(sqlite, limit, deps.now?.() ?? Date.now());
  if (jobs.length === 0) return { state: "idle" };
  let count = 0;
  for (const job of jobs) {
    if (deps.shouldStop?.()) return { state: "stopped", count };
    await runJob(sqlite, job, deps);
    count += 1;
  }
  return { state: "extracted", count };
}
