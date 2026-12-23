import type Database from "better-sqlite3";

/** Rows kept per actor. */
const SYNC_ACTIONS_RING = 5000;
const TRIM_EVERY = 500;
/** More than `TRIM_EVERY`, so an oversized log shrinks as rows arrive, and few enough to keep each trim short. */
const TRIM_LIMIT = 1000;

/**
 * Deletes up to `TRIM_LIMIT` rows that have `ring` newer ones from the same actor, so neither a
 * busy fish nor background work can push your own history out. Returns whether more may be left.
 */
export function trimSyncActions(
  sqlite: Database.Database,
  ring = SYNC_ACTIONS_RING,
): boolean {
  return sqlite.prepare(trimStatement(ring)).run().changes === TRIM_LIMIT;
}

/**
 * Trims from inside the insert, since scans, the ingest queue and other Pond processes all add
 * rows. A trigger that is already current is left alone, so opening an index doesn't wait for
 * another process's write.
 */
export function ensureSyncActionsRing(
  sqlite: Database.Database,
  ring = SYNC_ACTIONS_RING,
  every = TRIM_EVERY,
): void {
  const trigger = `CREATE TRIGGER sync_actions_ring AFTER INSERT ON sync_actions
  WHEN new.id % ${every} = 0 BEGIN
    ${trimStatement(ring)};
  END`;
  const current = sqlite
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'sync_actions_ring' AND sql = ?",
    )
    .get(trigger);
  if (current) return;
  sqlite
    .transaction(() => {
      sqlite.exec(`DROP TRIGGER IF EXISTS sync_actions_ring; ${trigger};`);
    })
    .immediate();
}

/** `sync_actions_actor_idx` holds both columns in this order, so finding old rows never reads their data. */
function trimStatement(ring: number): string {
  return `DELETE FROM sync_actions WHERE id IN (
    SELECT id FROM (
      SELECT id, lead(id, ${ring}) OVER (PARTITION BY actor ORDER BY id) AS newer
        FROM sync_actions
    ) WHERE newer IS NOT NULL LIMIT ${TRIM_LIMIT}
  )`;
}
