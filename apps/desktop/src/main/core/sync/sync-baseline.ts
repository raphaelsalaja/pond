import { deletedSourceIds, saves } from "@pond/schema/db";
import type {
  ConnectedAccount,
  SourceSyncPrefs,
  SyncContinuation,
} from "@pond/schema/db";
import { and, count, desc, eq, isNull, or, sql } from "drizzle-orm";
import { getDb } from "../../db";
import { knownIdsForFetch, trashedBaselineWhere } from "../deleted-sources";
import { getAccountSync, patchAccountSync } from "./accounts";

export { patchAccountSync } from "./accounts";

const RECENT_KNOWN_WINDOW = 1500;

export interface SyncBaseline {
  knownIds: Set<string>;
  total: number;
  full: boolean;
}

/** A split slide keeps its post's Source ID here, so the post stays known after the original save is purged. */
const knownIdColumns = {
  sourceId: saves.sourceId,
  postSourceId: sql<
    string | null
  >`json_extract(${saves.rawJson}, '$.split.sourceId')`,
};

export function knownIdsFromRows(
  rows: ReadonlyArray<{ sourceId: string; postSourceId: string | null }>,
): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    ids.add(row.sourceId);
    if (row.postSourceId) ids.add(row.postSourceId);
  }
  return ids;
}

export function syncBaselineWhere(
  account: Pick<ConnectedAccount, "id" | "source">,
) {
  if (account.source === "mymind") {
    return and(eq(saves.accountId, account.id), isNull(saves.deletedAt));
  }
  return and(
    eq(saves.source, account.source),
    or(eq(saves.accountId, account.id), isNull(saves.accountId)),
    isNull(saves.deletedAt),
  );
}

export async function loadAllKnownIds(
  account: Pick<ConnectedAccount, "id" | "source">,
): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db
    .select(knownIdColumns)
    .from(saves)
    .where(syncBaselineWhere(account));
  return knownIdsFromRows(rows);
}

export async function loadSyncBaseline(
  account: ConnectedAccount,
  forceFull: boolean,
): Promise<SyncBaseline> {
  const db = await getDb();
  const cfg = await getAccountSync(account.id);
  const full = forceFull || cfg.lastFullSyncAt === null;
  let liveIds: Set<string>;
  let total: number;
  if (full) {
    liveIds = await loadAllKnownIds(account);
    total = liveIds.size;
  } else {
    const rows = await db
      .select(knownIdColumns)
      .from(saves)
      .where(syncBaselineWhere(account))
      .orderBy(desc(saves.savedAt))
      .limit(RECENT_KNOWN_WINDOW);
    liveIds = knownIdsFromRows(rows);
    const totalRow = db
      .select({ c: count() })
      .from(saves)
      .where(syncBaselineWhere(account))
      .get();
    total = totalRow?.c ?? liveIds.size;
  }
  /** Fetch Older Saves keeps the live set, so an explicit full walk can import a deleted source again. */
  const dismissedIds = forceFull
    ? new Set<string>()
    : await loadDismissedSourceIds(account);
  return {
    knownIds: knownIdsForFetch({ forceFull, liveIds, dismissedIds }),
    total,
    full,
  };
}

async function loadDismissedSourceIds(
  account: Pick<ConnectedAccount, "id" | "source">,
): Promise<Set<string>> {
  const db = await getDb();
  const trashed = await db
    .select(knownIdColumns)
    .from(saves)
    .where(trashedBaselineWhere(account));
  const removed = await db
    .select({ sourceId: deletedSourceIds.sourceId })
    .from(deletedSourceIds)
    .where(eq(deletedSourceIds.source, account.source));
  const ids = knownIdsFromRows(trashed);
  for (const row of removed) ids.add(row.sourceId);
  return ids;
}

export async function countSavesForAccount(
  account: Pick<ConnectedAccount, "id" | "source">,
): Promise<number> {
  const db = await getDb();
  const totalRow = db
    .select({ c: count() })
    .from(saves)
    .where(syncBaselineWhere(account))
    .get();
  return totalRow?.c ?? 0;
}

export async function persistWatermark(
  accountId: string,
  opts: {
    full: boolean;
    newestId: string | null;
    total: number;
    resumeCursor?: string | null;
    continuation?: SyncContinuation | null;
    collectionsChecked?: boolean;
  },
): Promise<string> {
  const lastSyncedAt = new Date().toISOString();
  const patch: Partial<SourceSyncPrefs> = {
    lastSyncedAt,
    lastError: null,
    knownCount: opts.total,
  };
  if (opts.resumeCursor !== undefined) patch.resumeCursor = opts.resumeCursor;
  if (opts.continuation !== undefined) patch.continuation = opts.continuation;
  if (opts.newestId) patch.highWaterMark = opts.newestId;
  if (opts.full) patch.lastFullSyncAt = lastSyncedAt;
  if (opts.collectionsChecked) {
    patch.lastCollectionCheckAt = lastSyncedAt;
    patch.uncollectedFiledAt = lastSyncedAt;
  }
  await patchAccountSync(accountId, patch);
  return lastSyncedAt;
}
