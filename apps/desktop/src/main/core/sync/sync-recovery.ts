import { CANCEL_REASON, deletedSourceIds, saves, tasks } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import { and, eq, exists, notExists } from "drizzle-orm";
import type { Db } from "../../db";
import { loadHealableSourceIds } from "../pipeline/healable-saves";

/**
 * Posts a seeded sync can heal from the Capture its list walk already read: Saves that failed or are
 * still retrying, and posts deleted before their Save held a Capture.
 */
export interface SyncRecovery {
  healable: Set<string>;
  revivable: Set<string>;
}

function libraryRowFor(db: Db) {
  return db
    .select({ id: saves.id })
    .from(saves)
    .where(
      and(
        eq(saves.source, deletedSourceIds.source),
        eq(saves.sourceId, deletedSourceIds.sourceId),
      ),
    );
}

export function loadSyncRecovery(db: Db, source: Source): SyncRecovery {
  const revived = db
    .select({ sourceId: deletedSourceIds.sourceId })
    .from(deletedSourceIds)
    .where(
      and(
        eq(deletedSourceIds.source, source),
        eq(deletedSourceIds.incomplete, true),
        notExists(libraryRowFor(db)),
      ),
    )
    .all();
  return {
    healable: loadHealableSourceIds(db, source),
    revivable: new Set(revived.map((row) => row.sourceId)),
  };
}

/**
 * What a list Source's sync may heal: Saves still waiting for their post, and failed ones. Someone who deletes
 * or cancels a waiting Save is turning the post down, so those stay as they left them.
 */
export function loadListRecovery(db: Db, source: Source): SyncRecovery {
  const cancelled = db
    .selectDistinct({ sourceId: saves.sourceId })
    .from(saves)
    .innerJoin(tasks, eq(tasks.saveId, saves.id))
    .where(
      and(
        eq(saves.source, source),
        eq(saves.status, "failed"),
        eq(tasks.status, "cancelled"),
        eq(tasks.lastError, CANCEL_REASON),
      ),
    )
    .all();
  const healable = loadHealableSourceIds(db, source);
  for (const { sourceId } of cancelled) healable.delete(sourceId);
  return { healable, revivable: new Set() };
}

/**
 * Entries to queue beside the fresh ones. Each needs a Seed: without one, the next attempt would repeat
 * the harvest that already failed, and a revived post would come back with nothing new.
 */
export function pickRecovery<Entry, Seed>(
  entries: ReadonlyArray<Entry>,
  recovery: SyncRecovery,
  read: {
    sourceId: (entry: Entry) => string;
    seed: (entry: Entry) => Seed | null;
  },
  fresh: ReadonlySet<string>,
): Array<Entry> {
  const picked = new Map<string, Entry>();
  for (const entry of entries) {
    const id = read.sourceId(entry);
    if (fresh.has(id) || picked.has(id)) continue;
    if (!recovery.healable.has(id) && !recovery.revivable.has(id)) continue;
    if (read.seed(entry) === null) continue;
    picked.set(id, entry);
  }
  return [...picked.values()];
}

/** A tombstone for a post that is back in the Library no longer stands for a deletion. */
export function forgetRevivedDeletions(db: Db, source: Source): number {
  return db
    .delete(deletedSourceIds)
    .where(
      and(
        eq(deletedSourceIds.source, source),
        eq(deletedSourceIds.incomplete, true),
        exists(libraryRowFor(db)),
      ),
    )
    .run().changes;
}
