import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { eventTables, libraryTables } from "./tables";

const combinedSchema = { ...libraryTables, ...eventTables };

export type Db = BetterSQLite3Database<typeof combinedSchema> & {
  $raw: Database.Database;
};

/** Page cache per connection; reads mostly come through mmap, so a large cache only holds memory at idle. */
const LIBRARY_CACHE_KIB = 16_384;
export const GLOBAL_CACHE_KIB = 2048;

/**
 * SQLite's own ceiling. The map is address space, not memory, and a smaller one left most of a
 * 600 MB index on the slow path, where a first full read took four to ten times as long.
 */
const MMAP_BYTES = 2_147_418_112;

export function openSqlite(
  file: string,
  cacheKiB = LIBRARY_CACHE_KIB,
): Database.Database {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("temp_store = MEMORY");
  sqlite.pragma(`mmap_size = ${MMAP_BYTES}`);
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma(`cache_size = -${cacheKiB}`);
  sqlite.pragma("wal_autocheckpoint = 2000");
  /**
   * Without statistics the planner can pick a `status` index for a per-Save lookup and scan every
   * task once per Save, which froze the main thread for 24 s at 150,000 tasks. This analyzes only
   * tables that changed enough, reading at most 400 rows per index, so it costs milliseconds.
   */
  sqlite.pragma("analysis_limit = 400");
  sqlite.pragma("optimize = 0x10002");
  return sqlite;
}

export function wrapSqlite(sqlite: Database.Database): Db {
  const drizzled = drizzle(sqlite, { schema: combinedSchema });
  return Object.assign(drizzled, { $raw: sqlite });
}
