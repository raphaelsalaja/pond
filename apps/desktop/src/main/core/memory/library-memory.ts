import log from "electron-log/main.js";
import type { Db } from "../../db";
import { labelWork } from "../../lib/main-thread-work";
import { memoryEmbedder } from "../query-embeddings";
import { backfillMemoryVectors, reconcileMemory } from "./memory-index";
import type { MemoryReconcileReport } from "./memory-index";

/**
 * The pass running for each Library's index. One slot for the whole app would let a pass
 * still finishing for a Library that closed swallow the first pass of the one that opened.
 */
const embedding = new Map<Db["$raw"], Promise<void>>();

/** Fills missing memory vectors one batch at a time, one pass per Library at a time. */
export function embedLibraryMemory(db: Db, embedderFor = memoryEmbedder): void {
  const sqlite = db.$raw;
  if (embedding.has(sqlite)) return;
  embedding.set(
    sqlite,
    (async () => {
      const embedder = await embedderFor();
      if (!embedder) return;
      for (;;) {
        if (!sqlite.open) return;
        const batch = await backfillMemoryVectors(sqlite, embedder);
        if (!batch.hasMore) return;
      }
    })()
      .catch((cause: unknown) =>
        log.warn("[pond memory] couldn't embed memory", cause),
      )
      .finally(() => {
        embedding.delete(sqlite);
      }),
  );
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
