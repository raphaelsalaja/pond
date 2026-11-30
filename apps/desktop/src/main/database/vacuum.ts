import type Database from "better-sqlite3";
import { z } from "zod";

const MIB = 1024 * 1024;

/** Rewriting the file costs about one copy of the live data, so it only runs once a large share of the file is free pages. */
const MIN_FREE_BYTES = 64 * MIB;
const MIN_FREE_RATIO = 0.25;

const PragmaNumberSchema = z.number().int().nonnegative();

function pragmaNumber(sqlite: Database.Database, name: string): number {
  return PragmaNumberSchema.parse(sqlite.pragma(name, { simple: true }));
}

/**
 * SQLite never shrinks a file on its own; deleted rows leave free pages at the high-water mark.
 * The index also holds data nothing else does (fish chats, embeddings, the ingest queue), so it is only ever compacted, never deleted.
 * @returns The bytes reclaimed, or 0 when the file was not worth compacting.
 */
export function reclaimFreePages(
  sqlite: Database.Database,
  thresholds = { minFreeBytes: MIN_FREE_BYTES, minFreeRatio: MIN_FREE_RATIO },
): number {
  const pageSize = pragmaNumber(sqlite, "page_size");
  const pages = pragmaNumber(sqlite, "page_count");
  const free = pragmaNumber(sqlite, "freelist_count");
  const freeBytes = free * pageSize;
  if (pages === 0) return 0;
  if (freeBytes < thresholds.minFreeBytes) return 0;
  if (free / pages < thresholds.minFreeRatio) return 0;
  const tempStore = pragmaNumber(sqlite, "temp_store");
  /** VACUUM builds the new file in temp storage; on disk, so a large index doesn't need its size in memory. */
  sqlite.pragma("temp_store = FILE");
  try {
    sqlite.exec("VACUUM");
    /** In WAL mode the rewritten pages sit in the log until a checkpoint moves them and truncates both files. */
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
  } finally {
    sqlite.pragma(`temp_store = ${tempStore}`);
  }
  return Math.max(0, (pages - pragmaNumber(sqlite, "page_count")) * pageSize);
}
