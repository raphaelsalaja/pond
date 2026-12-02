import type Database from "better-sqlite3";

/** Rows kept per actor group: changes made by a fish, and every other change. */
export const SYNC_ACTIONS_RING = 5000;

/**
 * Keeps the newest `ring` sync actions made by a fish and, separately, the
 * newest `ring` of every other actor, so a busy fish can neither push your own
 * history out nor grow the table without bound.
 */
export function trimSyncActions(
  raw: Database.Database,
  ring = SYNC_ACTIONS_RING,
): void {
  raw
    .prepare(
      `DELETE FROM sync_actions WHERE actor != 'agent' AND id <= (
         SELECT id FROM sync_actions WHERE actor != 'agent' ORDER BY id DESC LIMIT 1 OFFSET ?
       )`,
    )
    .run(ring);
  raw
    .prepare(
      `DELETE FROM sync_actions WHERE actor = 'agent' AND id <= (
         SELECT id FROM sync_actions WHERE actor = 'agent' ORDER BY id DESC LIMIT 1 OFFSET ?
       )`,
    )
    .run(ring);
}
