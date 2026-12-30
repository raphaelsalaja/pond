import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  deletedSourceIds,
  folders,
  libraryScan,
  saveFolders,
  saves,
  syncActions,
  tasks,
} from "@pond/schema/db";
import type { SyncAction } from "@pond/schema/db";
import { NOTIFICATION_TARGET_SAVES_MAX } from "@shared/notification-contracts";
import { isAuxiliaryKind } from "@shared/save-file-names";
import {
  and,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import { getDb } from "../db";
import type { Db } from "../db";
import {
  canonicalSourceId,
  DUPLICATE_SOURCE_ID_PATTERN,
  duplicateSourceId,
  isDuplicateSourceId,
} from "../lib/duplicate-source-id";
import {
  forgetIndexedInfo,
  hashInfoText,
  indexedInfoHash,
  rememberIndexedInfo,
} from "../lib/info-ledger";
import {
  listSaveFolderIds,
  readSaveMetadata,
  scanLibrary,
  statSaveRecord,
} from "../lib/library";
import type { SaveRecordStat } from "../lib/library";
import { INFO_FILE, inboxFromInfo } from "../lib/library-format";
import { labelWork } from "../lib/main-thread-work";
import { nextTurn } from "../lib/next-turn";
import { withRawSlim } from "../lib/raw-slim";
import { libraryRoot, saveDirIn, trashSaveDirIn } from "../paths";
import { syncDeletedSources } from "./deleted-sources-bundle";
import { withEmbeddingInputCheck } from "./embedding-input";
import { readEnrichmentSidecar } from "./enrichment-sidecar";
import { reconcileLibraryExcerpts } from "./excerpts/active-excerpts";
import { broadcastSyncAction, withMutationScope } from "./executor";
import {
  runInterruptibleTransfer,
  runLibraryTransfer,
} from "./library-transfers";
import { startLibraryWatch } from "./library-watch";
import type { LibraryChanges } from "./library-watch";
import { reconcileLibraryMemory } from "./memory/library-memory";
import { libraryStillOpen } from "./open-library";
import {
  reloadOrganizationBundle,
  takeFoldersReloaded,
} from "./organization-bundle";
import { reloadLibraryPrefs } from "./prefs";
import { libraryMediaMetadata } from "./storage/library-media-storage";
import { reloadTagsWithActions } from "./tags-bundle";
import {
  fileNameKey,
  isVectorFileName,
  ownFileNames,
} from "./text-embedding/library-vector";

export interface MissingOriginal {
  id: string;
  title: string | null;
}

export async function reconcileLibrary(): Promise<{
  updated: number;
  total: number;
  missingFiles: Array<MissingOriginal>;
}> {
  const root = libraryRoot();
  return labelWork("library:scan", () =>
    runInterruptibleTransfer(
      async (signal) => {
        const db = await getDb();
        syncDeletedSources(db, root);
        /** Memory is a few small files, so it's back before the Saves scan, which can take minutes on a fresh index. */
        await reconcileMemoryQuietly(db, root);
        signal.throwIfAborted();
        await reconcileExcerptsQuietly(db, root);
        signal.throwIfAborted();
        await reloadLibraryPrefs();
        signal.throwIfAborted();
        return reconcileLibraryIndex({
          db,
          root,
          signal,
          mutate: withMutationScope,
          changed: broadcastSyncAction,
          duplicates: notifyDuplicateCopies,
        });
      },
      () => libraryStillOpen() && libraryRoot() === root,
    ),
  );
}

/** Memory has its own index; a file Pond can't read there never stops the Saves scan. */
async function reconcileMemoryQuietly(db: Db, root: string): Promise<void> {
  await reconcileLibraryMemory(db, root).catch((cause: unknown) =>
    log.warn("[pond memory] reconcile failed", cause),
  );
}

/** Excerpts have their own index; a file Pond can't read there never stops the Saves scan. */
async function reconcileExcerptsQuietly(db: Db, root: string): Promise<void> {
  await reconcileLibraryExcerpts(db, root).catch((cause: unknown) =>
    log.warn("[pond excerpts] reconcile failed", cause),
  );
}

/** Rules skip Folder changes with this reason: the Mac that filed a Save already ran its Rules. */
const SCAN_REASON = "library-scan";

/**
 * Follows the open Library for records and Folders that change while Pond runs.
 * `onRequests` runs when `requests/` changes, or on each walk where nothing watches.
 */
export function watchLibraryChanges(
  root: string,
  onRequests: () => void,
  onVectors: (saveIds: ReadonlyArray<string>) => void = () => {},
): () => void {
  return startLibraryWatch({
    root,
    platform: process.platform,
    apply: (changes) => {
      if (changes.requests) onRequests();
      if (changes.vectors?.size) onVectors([...changes.vectors]);
      return labelWork("library:changes", () =>
        reconcileLibraryChanges(root, changes),
      );
    },
    poll: () => {
      onRequests();
      return labelWork("library:poll", () => reconcileChangedRecords(root));
    },
  });
}

/** Applies changes the Library watcher saw, through the same steps as a full scan. */
async function reconcileLibraryChanges(
  root: string,
  changes: LibraryChanges,
): Promise<void> {
  if (!libraryStillOpen() || libraryRoot() !== root) return;
  if (changes.settings) await reloadLibraryPrefs();
  await runLibraryTransfer(async () => {
    const db = await getDb();
    if (changes.memory) await reconcileMemoryQuietly(db, root);
    if (changes.excerpts) await reconcileExcerptsQuietly(db, root);
    if (changes.saves.size === 0 && !changes.organization && !changes.tags) {
      return;
    }
    await applyLibraryChanges(
      { db, root, mutate: withMutationScope, changed: broadcastSyncAction },
      changes,
    );
  });
}

/** Walks every record without the originals check a full scan makes, for platforms that can't watch the Library. */
async function reconcileChangedRecords(root: string): Promise<void> {
  if (!libraryStillOpen() || libraryRoot() !== root) return;
  await runInterruptibleTransfer(
    async (signal) => {
      const runtime: LibraryScanRuntime = {
        db: await getDb(),
        root,
        signal,
        mutate: withMutationScope,
        changed: broadcastSyncAction,
      };
      const copies = { found: false };
      try {
        await walkRecords(runtime, copies);
      } finally {
        await settleDuplicateCopies(runtime, copies.found);
      }
      await reconcileMemoryQuietly(runtime.db, root);
    },
    () => libraryStillOpen() && libraryRoot() === root,
  );
}

export async function applyLibraryChanges(
  runtime: LibraryScanRuntime,
  changes: LibraryChanges,
): Promise<number> {
  const { db } = runtime;
  const ids = new Set(changes.saves);
  if (changes.organization) {
    await reconcileOrganizationBundle(runtime);
    if (takeFoldersReloaded(db)) {
      for (const id of savesAwaitingFolders(db)) ids.add(id);
    }
  }
  if (changes.tags) {
    await reconcileTagsBundle(runtime);
  }
  return reconcileSavesIndex(runtime, ids);
}

async function reconcileOrganizationBundle(
  runtime: LibraryScanRuntime,
): Promise<void> {
  const { db, root } = runtime;
  const actions = await runtime.mutate(async () =>
    reloadOrganizationBundle(db, root, SCAN_REASON),
  );
  for (const action of actions) runtime.changed(action);
}

async function reconcileTagsBundle(runtime: LibraryScanRuntime): Promise<void> {
  const { db, root } = runtime;
  const actions = await runtime.mutate(async () =>
    reloadTagsWithActions(db, root, SCAN_REASON),
  );
  for (const action of actions) runtime.changed(action);
}

export interface LibraryScanRuntime {
  db: Db;
  root: string;
  /** Stops a full scan between two Saves. The next scan skips the Saves this one already read. */
  signal?: AbortSignal;
  mutate<T>(operation: () => Promise<T>): Promise<T>;
  changed(action: SyncAction): void;
  /** Called after a scan with every live pair of Saves of one post, and whether this scan found a new one. */
  duplicates?(report: DuplicateCopies): Promise<void>;
}

export interface DuplicateCopies {
  /** Each pair holds the Save that keeps the post's Source ID first, then the copy. */
  pairs: Array<[string, string]>;
  found: boolean;
}

export async function reconcileLibraryIndex(
  runtime: LibraryScanRuntime,
): Promise<{
  updated: number;
  total: number;
  missingFiles: Array<MissingOriginal>;
}> {
  await reconcileOrganizationBundle(runtime);
  await reconcileTagsBundle(runtime);
  const copies = { found: false };
  try {
    const walk = await walkRecords(runtime, copies);
    const { total } = walk;
    let { updated } = walk;
    updated += await dropSavesWithoutRecords(runtime);
    await dropStampsWithoutSaves(runtime);
    const retired = await markRowsWithMissingOriginals(runtime);
    updated += retired.updated;
    log.info(
      `[pond scan] updated=${updated} total=${total} missing=${retired.missingFiles.length}`,
    );
    return { updated, total, missingFiles: retired.missingFiles };
  } finally {
    /** A stopped scan reports its copies too: the next one skips these records and wouldn't find them again. */
    await settleDuplicateCopies(runtime, copies.found);
  }
}

async function walkRecords(
  runtime: LibraryScanRuntime,
  copies: { found: boolean },
): Promise<{ updated: number; total: number }> {
  let updated = 0;
  let total = 0;
  for await (const entry of scanLibrary(runtime.root)) {
    runtime.signal?.throwIfAborted();
    total++;
    if (await reconcileSaveRecord(runtime, entry, copies)) updated++;
  }
  return { updated, total };
}

/**
 * Indexes item folders the index has never seen, such as Saves another computer wrote to a shared
 * Library, so a Save of the same post isn't created a second time. Returns how many it indexed.
 */
export async function indexUnseenLibraryItems(
  runtime: LibraryScanRuntime,
): Promise<number> {
  let ids: Array<string>;
  try {
    ids = await listSaveFolderIds(join(runtime.root, "items"));
  } catch {
    return 0;
  }
  const known = new Set(
    runtime.db
      .select({ id: saves.id })
      .from(saves)
      .all()
      .map((row) => row.id),
  );
  const unseen = ids.filter((id) => !known.has(id));
  if (unseen.length === 0) return 0;
  let updated = 0;
  const copies = { found: false };
  for (const id of unseen) {
    const entry = await statSaveRecord(runtime.root, id);
    if (!entry) continue;
    if (await reconcileSaveRecord(runtime, entry, copies)) updated++;
  }
  await settleDuplicateCopies(runtime, copies.found);
  if (updated > 0) log.info(`[pond scan] indexed unseen items=${updated}`);
  return updated;
}

export async function indexUnseenItemsInLibrary(): Promise<number> {
  return indexUnseenLibraryItems({
    db: await getDb(),
    root: libraryRoot(),
    mutate: withMutationScope,
    changed: broadcastSyncAction,
    duplicates: notifyDuplicateCopies,
  });
}

/** Reconciles only the named Saves, for records that changed on disk while Pond runs. */
async function reconcileSavesIndex(
  runtime: LibraryScanRuntime,
  ids: Iterable<string>,
): Promise<number> {
  let updated = 0;
  const copies = { found: false };
  for (const id of ids) {
    const entry = await statSaveRecord(runtime.root, id);
    if (entry) {
      if (await reconcileSaveRecord(runtime, entry, copies)) updated++;
      continue;
    }
    forgetIndexedInfo(infoPath(runtime.root, id));
    if (
      await runtime.mutate(() =>
        markMissingOriginalsFailed(runtime, id, GONE_STAMP),
      )
    ) {
      updated++;
    }
  }
  await settleDuplicateCopies(runtime, copies.found);
  return updated;
}

/** Saves whose record named a Folder the index didn't have yet, which a newer `organization.json` may now supply. */
function savesAwaitingFolders(db: Db): Array<string> {
  return db
    .select({ id: libraryScan.itemId })
    .from(libraryScan)
    .where(isNull(libraryScan.sha256))
    .all()
    .map((row) => row.id);
}

/** A stamp written when a Save's directory is gone, so the next walk that finds it reads it again. */
const GONE_STAMP: ScanStamp = {
  mtimeMs: 0,
  ctimeMs: null,
  size: null,
  sha256: null,
};

/** Marks a stamp for a directory that has no record, so an unchanged directory is not examined twice. */
const NO_RECORD = "none";

/** Marks a record that named a Folder the index lacked. It never matches a content hash, so the file stays foreign and keeps its Folders. */
const AWAITING_FOLDERS = "awaiting-folders";

interface ScanStamp {
  mtimeMs: number;
  ctimeMs: number | null;
  size: number | null;
  sha256: string | null;
}

function infoPath(root: string, id: string): string {
  return join(saveDirIn(root, id), INFO_FILE);
}

function stampFor(entry: SaveRecordStat, sha256: string | null): ScanStamp {
  return {
    mtimeMs: entry.mtimeMs,
    ctimeMs: entry.ctimeMs,
    size: entry.size,
    sha256,
  };
}

/** Sync tools keep the sender's mtime, so the record also has to keep its ctime and size before reconcile trusts the stored hash. */
function sameRecord(
  stamp: typeof libraryScan.$inferSelect,
  entry: SaveRecordStat,
): boolean {
  return (
    stamp.sha256 !== null &&
    stamp.mtimeMs === entry.mtimeMs &&
    stamp.ctimeMs === entry.ctimeMs &&
    stamp.size === entry.size
  );
}

function prepareStampQuery(db: Db) {
  return db
    .select(getTableColumns(libraryScan))
    .from(libraryScan)
    .innerJoin(saves, eq(saves.id, libraryScan.itemId))
    .where(eq(libraryScan.itemId, sql.placeholder("id")))
    .prepare();
}

const stampQueries = new WeakMap<Db, ReturnType<typeof prepareStampQuery>>();

/** A scan asks this once per Save, and building the query each time cost more than running it. */
function stampQuery(db: Db) {
  const known = stampQueries.get(db);
  if (known) return known;
  const prepared = prepareStampQuery(db);
  stampQueries.set(db, prepared);
  return prepared;
}

async function reconcileSaveRecord(
  runtime: LibraryScanRuntime,
  entry: SaveRecordStat,
  copies: { found: boolean },
): Promise<boolean> {
  const { db, root } = runtime;
  const { id } = entry;
  const path = infoPath(root, id);
  return runtime.mutate(async () => {
    /** A stamp outlives a purged Save, so it only counts while the index still holds that Save. */
    const stamp = stampQuery(db).get({ id });
    if (stamp && sameRecord(stamp, entry)) {
      if (entry.record && stamp.sha256 && stamp.sha256 !== NO_RECORD) {
        rememberIndexedInfo(path, stamp.sha256);
      }
      return false;
    }

    const read = entry.record
      ? await readSaveMetadata(id, root)
      : { status: "missing" as const };
    if (read.status !== "ok") {
      forgetIndexedInfo(path);
      return markMissingOriginalsFailed(
        runtime,
        id,
        stampFor(entry, read.status === "missing" ? NO_RECORD : null),
      );
    }
    const { metadata } = read;
    const hash = hashInfoText(read.text);

    const prior = db.select().from(saves).where(eq(saves.id, id)).get();
    /** Content the index already holds, such as Pond's own write or a sync tool touching the file. A failed row still reads it, in case its originals came back. */
    if (
      prior &&
      prior.status !== "failed" &&
      (stamp?.sha256 === hash || indexedInfoHash(path) === hash)
    ) {
      stampScan(db, id, stampFor(entry, hash));
      rememberIndexedInfo(path, hash);
      return false;
    }

    if (!metadata.source || !metadata.sourceId || !metadata.url) {
      log.warn("[pond scan] skipping item with incomplete metadata", {
        id,
        hasSource: Boolean(metadata.source),
        hasSourceId: Boolean(metadata.sourceId),
        hasUrl: Boolean(metadata.url),
      });
      stampScan(db, id, stampFor(entry, hash));
      return false;
    }

    const files = metadata.files;
    const tags = metadata.tags ?? [];

    try {
      const present = await originalsPresent(root, id, files);
      const enrichment = (await readEnrichmentSidecar(id, root)) ?? {};
      const inbox = inboxFromInfo(metadata.pond.inbox);
      const insertValues: typeof saves.$inferInsert = {
        ...enrichment,
        ...metadata.pond.userData,
        ...inbox,
        id,
        status: present ? "complete" : "failed",
        source: metadata.source,
        sourceId: metadata.sourceId,
        importedFrom: metadata.importedFrom,
        url: metadata.url,
        title: metadata.name,
        description: metadata.pond.description ?? null,
        author: metadata.pond.author ?? null,
        notes: metadata.annotation || null,
        mediaUrl: null,
        mediaType: metadata.pond.mediaType ?? null,
        rawJson: metadata.pond.rawSource ?? null,
        tags,
        files,
        coverIndex: metadata.pond.coverIndex ?? 0,
        width: metadata.width,
        height: metadata.height,
        fileSize: metadata.size,
        deletedAt:
          metadata.deletedAt !== null ? new Date(metadata.deletedAt) : null,
        savedAt: new Date(metadata.importedAt),
        createdAt: new Date(metadata.btime),
        publishedAt:
          metadata.pond.publishedAt !== null &&
          metadata.pond.publishedAt !== undefined
            ? new Date(metadata.pond.publishedAt)
            : null,
      };
      const wasInsert = !prior;
      /** Both computers pick the same holder for the post's Source ID, so they show the same Save for it. */
      const holder = wasInsert
        ? db
            .select({ id: saves.id, savedAt: saves.savedAt })
            .from(saves)
            .where(
              and(
                eq(saves.source, metadata.source),
                eq(saves.sourceId, metadata.sourceId),
              ),
            )
            .get()
        : undefined;
      let displaced: string | null = null;
      if (holder) {
        copies.found = true;
        const held = {
          id: holder.id,
          savedAt:
            (await savedAtOnDisk(root, holder.id)) ?? holder.savedAt.getTime(),
        };
        if (savedFirst({ id, savedAt: metadata.importedAt }, held)) {
          displaced = holder.id;
        } else {
          insertValues.sourceId = duplicateSourceId(metadata.sourceId, id);
        }
        log.info("[pond scan] found a Duplicate of an indexed Save", {
          id,
          holder: holder.id,
          keeps: displaced ? id : holder.id,
        });
      }
      const updateSet = {
        ...enrichment,
        ...metadata.pond.userData,
        ...inbox,
        importedFrom: metadata.importedFrom,
        title: metadata.name,
        description: metadata.pond.description ?? null,
        author: metadata.pond.author ?? null,
        notes: metadata.annotation || null,
        tags,
        files,
        width: metadata.width,
        height: metadata.height,
        fileSize: metadata.size,
        deletedAt:
          metadata.deletedAt !== null ? new Date(metadata.deletedAt) : null,
      };
      const restored = restoreCompleteStatus(
        updateSet,
        prior?.status === "failed" && present && !hasUnfinishedTasks(db, id),
      );
      const scanned = prior
        ? withEmbeddingInputCheck(prior, restored)
        : restored;

      const known = new Set(
        metadata.folders.length === 0
          ? []
          : db
              .select({ id: folders.id })
              .from(folders)
              .where(inArray(folders.id, metadata.folders))
              .all()
              .map((row) => row.id),
      );
      const folderIds = metadata.folders.filter((folderId) =>
        known.has(folderId),
      );
      const awaitingFolders = folderIds.length < metadata.folders.length;
      const priorFolderIds = db
        .select({ folderId: saveFolders.folderId })
        .from(saveFolders)
        .where(eq(saveFolders.saveId, id))
        .all()
        .map((row) => row.folderId);
      const foldersChanged = !sameIds(priorFolderIds, folderIds);
      const rowChanged = !prior || !rowMatches(prior, scanned);

      const nextStamp = stampFor(entry, awaitingFolders ? null : hash);

      if (!rowChanged && !foldersChanged) {
        stampScan(db, id, nextStamp);
        rememberIndexedInfo(path, awaitingFolders ? AWAITING_FOLDERS : hash);
        return false;
      }

      const actions = db.transaction((tx) => {
        const out: Array<SyncAction> = [];
        if (displaced && metadata.sourceId) {
          const patch = {
            sourceId: duplicateSourceId(metadata.sourceId, displaced),
          };
          tx.update(saves).set(patch).where(eq(saves.id, displaced)).run();
          const moved = tx
            .insert(syncActions)
            .values({
              modelName: "save",
              modelId: displaced,
              action: "U",
              data: patch,
              actor: "system",
              actorReason: SCAN_REASON,
            })
            .returning()
            .all()[0];
          if (moved) out.push(moved);
        }
        if (rowChanged) {
          tx.insert(saves)
            .values(withRawSlim(insertValues))
            .onConflictDoUpdate({ target: saves.id, set: scanned })
            .run();
          const inserted = tx
            .insert(syncActions)
            .values({
              modelName: "save",
              modelId: id,
              action: wasInsert ? "I" : "U",
              data: wasInsert ? insertValues : scanned,
              actor: "system",
              actorReason: SCAN_REASON,
            })
            .returning()
            .all()[0];
          if (inserted) out.push(inserted);
        }

        tx.delete(saveFolders).where(eq(saveFolders.saveId, id)).run();
        for (const folderId of folderIds) {
          tx.insert(saveFolders)
            .values({ saveId: id, folderId })
            .onConflictDoNothing()
            .run();
        }
        if (foldersChanged && prior) {
          const filed = tx
            .insert(syncActions)
            .values({
              modelName: "save_folder",
              modelId: id,
              action: "U",
              data: { folderIds },
              prevData: { folderIds: priorFolderIds },
              actor: "system",
              actorReason: SCAN_REASON,
            })
            .returning()
            .all()[0];
          if (filed) out.push(filed);
        }
        stampScan(tx, id, nextStamp);
        return out;
      });
      rememberIndexedInfo(path, awaitingFolders ? AWAITING_FOLDERS : hash);
      for (const action of actions) runtime.changed(action);
      return true;
    } catch (error) {
      log.warn("[pond scan] upsert failed", { id, error });
      return false;
    }
  });
}

/** Files left in a folder whose Save was purged elsewhere, such as an enrichment written after the purge. */
const LEFTOVER_FILES = new Set(["enrichment.json", ".DS_Store"]);

/**
 * A vector, or a sync tool's conflicted copy of one, can also land after the purge. A file of
 * that name that is the Save's own original is no leftover.
 */
function isLeftover(name: string, own: ReadonlySet<string>): boolean {
  if (LEFTOVER_FILES.has(name)) return true;
  return isVectorFileName(name) && !own.has(fileNameKey(name));
}

/**
 * A purge on another computer removes the Save's folder, and the index here would keep listing it.
 * A trashed or tombstoned row whose folder is gone is that purge. A live row stays and is marked failed,
 * so it recovers if its folder comes back. Only rows the scan saw on disk qualify, so a queued Save whose folder doesn't exist yet stays.
 */
async function dropSavesWithoutRecords(
  runtime: LibraryScanRuntime,
): Promise<number> {
  const { db, root } = runtime;
  /** An unreachable Library says nothing about which Saves were purged. */
  if (!existsSync(join(root, "items"))) return 0;
  const rows = db
    .select({ id: saves.id, files: saves.files })
    .from(saves)
    .innerJoin(libraryScan, eq(libraryScan.itemId, saves.id))
    .leftJoin(
      deletedSourceIds,
      and(
        eq(deletedSourceIds.source, saves.source),
        eq(deletedSourceIds.sourceId, saves.sourceId),
      ),
    )
    .where(or(isNotNull(saves.deletedAt), isNotNull(deletedSourceIds.sourceId)))
    .all();
  let dropped = 0;
  for (const { id, files } of rows) {
    runtime.signal?.throwIfAborted();
    const own = ownFileNames({ files });
    if (!(await recordGone(root, id, own))) continue;
    await runtime.mutate(async () => {
      if (!(await recordGone(root, id, own))) return;
      const action = db.transaction((tx) => {
        tx.delete(saves).where(eq(saves.id, id)).run();
        tx.delete(libraryScan).where(eq(libraryScan.itemId, id)).run();
        return tx
          .insert(syncActions)
          .values({
            modelName: "save",
            modelId: id,
            action: "D",
            data: null,
            actor: "system",
            actorReason: "library-scan",
          })
          .returning()
          .all()[0];
      });
      await Promise.all(
        [saveDirIn(root, id), trashSaveDirIn(root, id)].map((directory) =>
          rm(directory, { recursive: true, force: true }),
        ),
      );
      if (action) runtime.changed(action);
      dropped++;
    });
  }
  if (dropped > 0) log.info(`[pond scan] dropped ${dropped} purged saves`);
  return dropped;
}

async function dropStampsWithoutSaves(
  runtime: LibraryScanRuntime,
): Promise<void> {
  const { db } = runtime;
  await runtime.mutate(async () => {
    db.delete(libraryScan)
      .where(
        notInArray(libraryScan.itemId, db.select({ id: saves.id }).from(saves)),
      )
      .run();
  });
}

const MissingSchema = z.object({ code: z.enum(["ENOENT", "ENOTDIR"]) });

/** True when neither folder for the Save holds anything but leftovers. */
async function recordGone(
  root: string,
  id: string,
  own: ReadonlySet<string>,
): Promise<boolean> {
  for (const directory of [saveDirIn(root, id), trashSaveDirIn(root, id)]) {
    let entries: Array<string>;
    try {
      entries = await readdir(directory);
    } catch (error) {
      if (MissingSchema.safeParse(error).success) continue;
      return false;
    }
    if (entries.some((name) => !isLeftover(name, own))) return false;
  }
  return true;
}

/** Indexed saves whose directories left with a moved library are not visited by the disk walk. */

/** The copy saved first keeps the post's Source ID; the ID breaks a tie the same way on every computer. */
function savedFirst(
  a: { id: string; savedAt: number },
  b: { id: string; savedAt: number },
): boolean {
  if (a.savedAt !== b.savedAt) return a.savedAt < b.savedAt;
  return a.id < b.id;
}

async function savedAtOnDisk(root: string, id: string): Promise<number | null> {
  const read = await readSaveMetadata(id, root);
  return read.status === "ok" ? read.metadata.importedAt : null;
}

/**
 * A Duplicate whose holder left the index takes the post's Source ID back, and every live pair is
 * reported so the Inbox can ask for a review.
 */
async function settleDuplicateCopies(
  runtime: LibraryScanRuntime,
  found: boolean,
): Promise<void> {
  const { db } = runtime;
  const indexed = db
    .select({
      id: saves.id,
      source: saves.source,
      sourceId: saves.sourceId,
      deletedAt: saves.deletedAt,
    })
    .from(saves)
    .where(
      /** Every Library change runs this. The inner query reads only the Source ID index, not each Save's row. */
      sql`${saves}.rowid IN (
        SELECT copy.rowid FROM ${saves} AS copy
        WHERE copy.source_id LIKE ${DUPLICATE_SOURCE_ID_PATTERN}
      )`,
    )
    .all()
    .filter((row) => isDuplicateSourceId(row.sourceId));
  const pairs: Array<[string, string]> = [];
  for (const row of indexed) {
    const sourceId = canonicalSourceId(row.sourceId);
    const holder = db
      .select({ id: saves.id, deletedAt: saves.deletedAt })
      .from(saves)
      .where(and(eq(saves.source, row.source), eq(saves.sourceId, sourceId)))
      .get();
    if (!holder) {
      await runtime.mutate(async () => {
        const patch = { sourceId };
        const action = db.transaction((tx) => {
          tx.update(saves).set(patch).where(eq(saves.id, row.id)).run();
          return tx
            .insert(syncActions)
            .values({
              modelName: "save",
              modelId: row.id,
              action: "U",
              data: patch,
              actor: "system",
              actorReason: SCAN_REASON,
            })
            .returning()
            .all()[0];
        });
        if (action) runtime.changed(action);
      });
      continue;
    }
    if (row.deletedAt === null && holder.deletedAt === null) {
      pairs.push([holder.id, row.id]);
    }
  }
  await runtime.duplicates?.({ pairs, found });
}

const DUPLICATE_COPIES_NOTIFICATION = "library-scan:duplicate-copies";

/** Posts one Notification when a scan finds a new pair, and clears it once no pair is left. */
async function notifyDuplicateCopies(report: DuplicateCopies): Promise<void> {
  const { notificationLog } = await import("./notifications");
  if (report.pairs.length === 0) {
    await notificationLog.resolve([DUPLICATE_COPIES_NOTIFICATION]);
    return;
  }
  if (!report.found) return;
  const count = report.pairs.length;
  await notificationLog.post({
    id: DUPLICATE_COPIES_NOTIFICATION,
    kind: "attention",
    priority: true,
    title:
      count === 1
        ? "A post was saved twice"
        : `${count} posts were saved twice`,
    body: "Another computer that shares this Library saved them before this one saw its copy. Review the Duplicates to merge each pair into one Save.",
    target: {
      type: "duplicates",
      saveIds: [...new Set(report.pairs.flat())].slice(
        0,
        NOTIFICATION_TARGET_SAVES_MAX,
      ),
    },
  });
}

const ORIGINALS_PAGE = 500;

/** Reads live Saves a page at a time, so a large Library's file lists are never parsed in one block. */
async function* settledSaves(db: Db) {
  let after = "";
  for (;;) {
    const page = db
      .select({
        id: saves.id,
        title: saves.title,
        status: saves.status,
        files: saves.files,
      })
      .from(saves)
      .where(
        and(
          gt(saves.id, after),
          isNull(saves.deletedAt),
          inArray(saves.status, ["complete", "failed"]),
        ),
      )
      .orderBy(saves.id)
      .limit(ORIGINALS_PAGE)
      .all();
    yield* page;
    const last = page.at(-1);
    if (!last || page.length < ORIGINALS_PAGE) return;
    after = last.id;
    await nextTurn();
  }
}

async function markRowsWithMissingOriginals(
  runtime: LibraryScanRuntime,
): Promise<{ updated: number; missingFiles: Array<MissingOriginal> }> {
  const missingFiles: Array<MissingOriginal> = [];
  let updated = 0;
  for await (const row of settledSaves(runtime.db)) {
    runtime.signal?.throwIfAborted();
    if (await originalsPresent(runtime.root, row.id, row.files)) {
      continue;
    }
    missingFiles.push({ id: row.id, title: row.title });
    if (row.status !== "complete") continue;
    await runtime.mutate(async () => {
      forgetIndexedInfo(infoPath(runtime.root, row.id));
      if (await markMissingOriginalsFailed(runtime, row.id, GONE_STAMP)) {
        updated++;
      }
    });
  }
  return { updated, missingFiles };
}

/** A record-less save with none of its originals on disk stops being `complete`, so enrichment stops scheduling work that always fails. */
async function markMissingOriginalsFailed(
  runtime: LibraryScanRuntime,
  id: string,
  stamp: ScanStamp,
): Promise<boolean> {
  const { db, root } = runtime;
  const row = db.select().from(saves).where(eq(saves.id, id)).get();
  if (!row || row.deletedAt !== null || row.status === "failed") {
    return false;
  }
  if (await originalsPresent(root, id, row.files)) {
    return false;
  }

  const updateSet = { status: "failed" as const };
  const action = db.transaction((tx) => {
    tx.update(saves).set(updateSet).where(eq(saves.id, id)).run();
    const inserted = tx
      .insert(syncActions)
      .values({
        modelName: "save",
        modelId: id,
        action: "U",
        data: updateSet,
        actor: "system",
        actorReason: SCAN_REASON,
      })
      .returning()
      .all()[0];
    stampScan(tx, id, stamp);
    return inserted;
  });
  if (action) runtime.changed(action);
  return true;
}

/** Scan revival is for missing originals returning; unfinished tasks mean the failure came from ingest, not disk repair. */
function hasUnfinishedTasks(db: Db, saveId: string): boolean {
  const rows = db
    .select({ status: tasks.status })
    .from(tasks)
    .where(eq(tasks.saveId, saveId))
    .all();
  return rows.some((task) => task.status !== "done");
}

function restoreCompleteStatus<T extends object>(
  update: T,
  restore: boolean,
): T | (T & { status: "complete" }) {
  if (!restore) return update;
  return { ...update, status: "complete" };
}

function stampScan(
  db: Pick<Awaited<ReturnType<typeof getDb>>, "insert">,
  itemId: string,
  stamp: ScanStamp,
): void {
  db.insert(libraryScan)
    .values({ itemId, ...stamp })
    .onConflictDoUpdate({
      target: libraryScan.itemId,
      set: { ...stamp, scannedAt: new Date() },
    })
    .run();
}

type SaveRow = typeof saves.$inferSelect;
type SaveValue = SaveRow[keyof SaveRow] | undefined;

/** Field values as reconcile would write them, so a record that matches its row writes nothing. A missing field and a null one compare equal. */
function rowSignature(entries: Array<[string, SaveValue]>): string {
  return JSON.stringify(
    entries
      .filter(([, value]) => value !== null && value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function rowMatches(prior: SaveRow, next: Partial<SaveRow>): boolean {
  const current = new Map<string, SaveValue>(Object.entries(prior));
  const entries: Array<[string, SaveValue]> = Object.entries(next);
  return (
    rowSignature(entries) ===
    rowSignature(entries.map(([key]) => [key, current.get(key)]))
  );
}

function sameIds(left: Array<string>, right: Array<string>): boolean {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

async function originalsPresent(
  root: string,
  id: string,
  files: Array<{ path: string; size: number; kind: string }>,
): Promise<boolean> {
  const originals = files.filter((file) => !isAuxiliaryKind(file.kind));
  for (const file of originals) {
    try {
      const actual = await libraryMediaMetadata(
        join(root, "items", `${id}.info`, file.path),
      );
      if (actual.originalSize !== file.size) return false;
    } catch {
      return false;
    }
  }
  return true;
}
