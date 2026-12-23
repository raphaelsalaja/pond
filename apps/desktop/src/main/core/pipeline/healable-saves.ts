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
  sql,
} from "drizzle-orm";
import type { Db } from "../../db";
import { isTerminalTaskError } from "./retry-policy";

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

/** Waiting for its first harvest, which a long import can hold for days behind the Source's limits. */
function waitingForHarvest(db: Db) {
  const waitingHarvest = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.saveId, saves.id),
        eq(tasks.op, "harvest_metadata"),
        inArray(tasks.status, ["pending", "deferred", "blocked"]),
      ),
    );
  return and(
    eq(saves.status, "ingesting"),
    sql`json_extract(${saves.rawJson}, '$.capture') IS NULL`,
    exists(waitingHarvest),
  );
}

/** Ingest gave up on the Save, or it is still ingesting with no Capture yet or a task that already failed. */
function healable(db: Db) {
  return and(
    isNull(saves.deletedAt),
    or(eq(saves.status, "failed"), retryingIngest(db), waitingForHarvest(db)),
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

/** How a Save's ingest last failed: whether any task died on a terminal error, and when the latest failure was. */
export interface SaveFailure {
  terminal: boolean;
  failedAt: Date | null;
}

export function loadSaveFailure(db: Db, saveId: string): SaveFailure {
  const rows = db
    .select({
      status: tasks.status,
      lastError: tasks.lastError,
      failedAt: tasks.failedAt,
      updatedAt: tasks.updatedAt,
    })
    .from(tasks)
    .where(and(eq(tasks.saveId, saveId), isNotNull(tasks.lastError)))
    .all();
  let terminal = false;
  let failedAt: Date | null = null;
  for (const row of rows) {
    if (row.status === "dead" && isTerminalTaskError(row.lastError)) {
      terminal = true;
    }
    const at = row.failedAt ?? row.updatedAt;
    if (at && (!failedAt || at > failedAt)) failedAt = at;
  }
  return { terminal, failedAt };
}
