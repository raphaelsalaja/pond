import type Database from "better-sqlite3";
import log from "electron-log/main.js";
import type { Db } from "../../db";
import { getDb } from "../../db";
import { labelWork } from "../../lib/main-thread-work";
import { resolvePaths } from "../../paths";
import { broadcastSyncAction } from "../executor";
import { reconcileExcerpts } from "./excerpt-index";
import type { ExcerptReconcileReport } from "./excerpt-index";
import { createExcerptWriter } from "./excerpt-writer";
import type { ExcerptWriter } from "./excerpt-writer";

/** Beside the index, not in the Library, so a synced Library never carries a lock to another Mac. */
function excerptLockPath(indexDb: string): string {
  return `${indexDb}.excerpts-lock`;
}

/** Tells every window these Excerpts changed. Nothing is stored: windows read them again. */
export function announceExcerpts(ids: ReadonlyArray<string>): void {
  for (const id of ids.length > 0 ? ids : ["*"]) {
    broadcastSyncAction({
      id: 0,
      batchId: null,
      modelName: "excerpt",
      modelId: id,
      action: "U",
      data: null,
      prevData: null,
      actor: "user",
      actorReason: null,
      createdAt: new Date(),
    });
  }
}

let bound: {
  sqlite: Database.Database;
  root: string;
  writer: ExcerptWriter;
} | null = null;

/** The writer for the Library open in this process. A Library switch binds a new one. */
export async function activeExcerptWriter(): Promise<ExcerptWriter> {
  const db = await getDb();
  const paths = resolvePaths();
  if (bound?.sqlite === db.$raw && bound.root === paths.libraryRoot) {
    return bound.writer;
  }
  const writer = createExcerptWriter({
    root: paths.libraryRoot,
    libraryId: paths.libraryId,
    sqlite: db.$raw,
    lockPath: excerptLockPath(paths.indexDb),
    changed: announceExcerpts,
  });
  bound = { sqlite: db.$raw, root: paths.libraryRoot, writer };
  return writer;
}

/**
 * Reads `excerpts/` into the open Library's index. Logs counts only: an
 * Excerpt holds the person's words, so its text stays out of logs.
 */
export async function reconcileLibraryExcerpts(
  db: Db,
  root: string,
): Promise<ExcerptReconcileReport> {
  const report = await labelWork("excerpts:scan", () =>
    reconcileExcerpts(db.$raw, root),
  );
  if (report.indexed > 0 || report.removed > 0 || report.issues.length > 0) {
    log.info("[pond excerpts] reconciled", {
      indexed: report.indexed,
      removed: report.removed,
      total: report.total,
      unreadable: report.issues.length,
    });
  }
  if (report.indexed > 0 || report.removed > 0) announceExcerpts([]);
  return report;
}
