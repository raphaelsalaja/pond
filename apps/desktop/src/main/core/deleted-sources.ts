import { deletedSourceIds, saves } from "@pond/schema/db";
import type { ConnectedAccount, SaveStatus, Source } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db";

/**
 * These purges remove a row so a later fetch can import it again.
 * A Save the user deleted is not one of them.
 */
const RELEASED_DELETES = new Set([
  "sync:import-filter:release",
  "split-save:rollback",
  "eagle-package-rollback",
]);

interface DeletedSourceSave {
  source: Source;
  sourceId: string;
  status?: SaveStatus | null;
  deletedAt?: Date | null;
  rawJson?: {
    capture?: Capture | null;
    importFilter?: string | null;
    split?: { sourceId?: string | null } | null;
  } | null;
}

export function remembersDeletedSource(
  save: Pick<DeletedSourceSave, "status" | "deletedAt" | "rawJson">,
  reason: string | null | undefined,
): boolean {
  if (reason && RELEASED_DELETES.has(reason)) return false;
  if (
    (save.deletedAt === null || save.deletedAt === undefined) &&
    save.status === "skipped" &&
    save.rawJson?.importFilter
  ) {
    return false;
  }
  return true;
}

interface DeletedSourceKey {
  source: Source;
  sourceId: string;
  incomplete: boolean;
}

/**
 * A Save still ingesting or failed with no Capture never showed its post, so deleting it most often clears
 * a broken row rather than rejects the post. Its tombstone still bars a bare re-import; only a sync that
 * holds a Seed for the post may bring it back. The Seed gives the Save a Capture, so deleting it again is final.
 */
function deletedBeforeCapture(
  save: Pick<DeletedSourceSave, "status" | "rawJson">,
): boolean {
  if (save.rawJson?.capture) return false;
  return save.status === "ingesting" || save.status === "failed";
}

/** The save's own Source ID, plus the post id a split slide still answers to. */
export function deletedSourceKeys(
  save: Pick<DeletedSourceSave, "source" | "sourceId" | "status" | "rawJson">,
): Array<DeletedSourceKey> {
  const incomplete = deletedBeforeCapture(save);
  const keys = [{ source: save.source, sourceId: save.sourceId, incomplete }];
  const postId = save.rawJson?.split?.sourceId;
  if (postId && postId !== save.sourceId) {
    keys.push({ source: save.source, sourceId: postId, incomplete });
  }
  return keys;
}

/** Deleting a Save that held a Capture makes its tombstone complete for good; a later deletion never turns it back. */
export function rememberDeletedSource(
  db: Db,
  save: Pick<DeletedSourceSave, "source" | "sourceId" | "status" | "rawJson">,
): void {
  db.insert(deletedSourceIds)
    .values(deletedSourceKeys(save))
    .onConflictDoUpdate({
      target: [deletedSourceIds.source, deletedSourceIds.sourceId],
      set: {
        incomplete: sql`${deletedSourceIds.incomplete} AND excluded.incomplete`,
      },
    })
    .run();
}

/**
 * Automatic fetching already knows dismissed ids.
 * An explicit full walk (`forceFull`, Fetch Older Saves) keeps the live set.
 */
export function knownIdsForFetch(input: {
  forceFull: boolean;
  liveIds: ReadonlySet<string>;
  dismissedIds: ReadonlySet<string>;
}): Set<string> {
  if (input.forceFull) return new Set(input.liveIds);
  const ids = new Set(input.liveIds);
  for (const id of input.dismissedIds) ids.add(id);
  return ids;
}

/** Trashed rows stay in the library, but the live baseline leaves them out. */
export function trashedBaselineWhere(
  account: Pick<ConnectedAccount, "id" | "source">,
) {
  if (account.source === "mymind") {
    return and(eq(saves.accountId, account.id), isNotNull(saves.deletedAt));
  }
  return and(
    eq(saves.source, account.source),
    or(eq(saves.accountId, account.id), isNull(saves.accountId)),
    isNotNull(saves.deletedAt),
  );
}
