import log from "electron-log/main.js";
import type { Db } from "../../db";
import { labelWork } from "../../lib/main-thread-work";
import { memoryEmbedder } from "../query-embeddings";
import { backfillMemoryVectors, reconcileMemory } from "./memory-index";
import type { MemoryReconcileReport } from "./memory-index";

let embedding: Promise<void> | null = null;

/** Fills missing memory vectors one batch at a time, once per Library at a time. */
export function embedLibraryMemory(db: Db): void {
  embedding ??= (async () => {
    const embedder = await memoryEmbedder();
    if (!embedder) return;
    for (;;) {
      if (!db.$raw.open) return;
      const batch = await backfillMemoryVectors(db.$raw, embedder);
      if (!batch.hasMore) return;
    }
  })()
    .catch((cause: unknown) =>
      log.warn("[pond memory] couldn't embed memory", cause),
    )
    .finally(() => {
      embedding = null;
    });
}

/**
 * Reads `memory/` into the open Library's index, then embeds what changed.
 * Logs counts only: memory is personal, so its paths and text stay out of logs.
 */
export async function reconcileLibraryMemory(
  db: Db,
  root: string,
): Promise<MemoryReconcileReport> {
  const report = await labelWork("memory:scan", () =>
    reconcileMemory(db.$raw, root),
  );
  if (report.indexed > 0 || report.removed > 0 || report.issues.length > 0) {
    log.info("[pond memory] reconciled", {
      indexed: report.indexed,
      removed: report.removed,
      total: report.total,
      unreadable: report.issues.length,
    });
  }
  embedLibraryMemory(db);
  return report;
}
