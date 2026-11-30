import { saves, tasks } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import {
  and,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  notExists,
  or,
} from "drizzle-orm";
import type { Db } from "../../db";

/**
 * A task that already failed and waits for its next attempt, or gave up before settlement marked the Save.
 * A running task is left alone: healing resets every task, and that must not cut off live work.
 */
function retryingIngest(db: Db) {
  const failedTask = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.saveId, saves.id),
        gt(tasks.attempts, 0),
        isNotNull(tasks.lastError),
        inArray(tasks.status, ["pending", "deferred", "dead"]),
      ),
    );
  const runningTask = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.saveId, saves.id), eq(tasks.status, "running")));
  return and(
    eq(saves.status, "ingesting"),
    exists(failedTask),
    notExists(runningTask),
  );
}

/** Ingest gave up on the Save, or it is still ingesting with a task that already failed. */
function healable(db: Db) {
  return and(
    isNull(saves.deletedAt),
    or(eq(saves.status, "failed"), retryingIngest(db)),
  );
}

/** Whether a Seed arriving for this Save should replace its Capture and restart ingest. */
export function isHealableSave(db: Db, saveId: string): boolean {
  return (
    db
      .select({ id: saves.id })
      .from(saves)
      .where(and(eq(saves.id, saveId), healable(db)))
      .get() !== undefined
  );
}

/** Source IDs of a Source's Saves that a sync holding their Seed can heal. */
export function loadHealableSourceIds(db: Db, source: Source): Set<string> {
  const rows = db
    .select({ sourceId: saves.sourceId })
    .from(saves)
    .where(and(eq(saves.source, source), healable(db)))
    .all();
  return new Set(rows.map((row) => row.sourceId));
}
