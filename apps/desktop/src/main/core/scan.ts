import { join } from "node:path";
import {
  folders,
  libraryScan,
  saveFolders,
  saves,
  syncActions,
  tasks,
} from "@pond/schema/db";
import type { SyncAction } from "@pond/schema/db";
import { isAuxiliaryKind } from "@shared/save-file-names";
import { eq, inArray, isNull } from "drizzle-orm";
import log from "electron-log/main.js";
import { getDb } from "../db";
import type { Db } from "../db";
import {
  forgetIndexedInfo,
  hashInfoText,
  indexedInfoHash,
  rememberIndexedInfo,
} from "../lib/info-ledger";
import { readSaveMetadata, scanLibrary, statSaveRecord } from "../lib/library";
import type { SaveRecordStat } from "../lib/library";
import { INFO_FILE, inboxFromInfo } from "../lib/library-format";
import { withRawSlim } from "../lib/raw-slim";
import { libraryRoot, saveDirIn } from "../paths";
import { readEnrichmentSidecar } from "./enrichment-sidecar";
import { broadcastSyncAction, withMutationScope } from "./executor";
import { runLibraryTransfer } from "./library-transfers";
import { startLibraryWatch } from "./library-watch";
import type { LibraryChanges } from "./library-watch";
import { reloadOrganizationBundle } from "./organization-bundle";
import { libraryMediaMetadata } from "./storage/library-media-storage";

export interface MissingOriginal {
  id: string;
  title: string | null;
}

export async function reconcileLibrary(): Promise<{
  updated: number;
  total: number;
  missingFiles: Array<MissingOriginal>;
}> {
  return runLibraryTransfer(async () =>
    reconcileLibraryIndex({
      db: await getDb(),
      root: libraryRoot(),
      mutate: withMutationScope,
      changed: broadcastSyncAction,
    }),
  );
}

/** Rules skip Folder changes with this reason: the Mac that filed a Save already ran its Rules. */
const SCAN_REASON = "library-scan";

/** Follows the open Library for records and Folders that change while Pond runs. */
export function watchLibraryChanges(root: string): () => void {
  return startLibraryWatch({
    root,
    platform: process.platform,
    apply: (changes) => reconcileLibraryChanges(root, changes),
    poll: () => reconcileChangedRecords(root),
  });
}

/** Applies changes the Library watcher saw, through the same steps as a full scan. */
async function reconcileLibraryChanges(
  root: string,
  changes: LibraryChanges,
): Promise<void> {
  if (libraryRoot() !== root) return;
  await runLibraryTransfer(async () =>
    applyLibraryChanges(
      {
        db: await getDb(),
        root,
        mutate: withMutationScope,
        changed: broadcastSyncAction,
      },
      changes,
    ),
  );
}

/** Walks every record without the originals check a full scan makes, for platforms that can't watch the Library. */
async function reconcileChangedRecords(root: string): Promise<void> {
  if (libraryRoot() !== root) return;
  await runLibraryTransfer(async () => {
    const runtime: LibraryScanRuntime = {
      db: await getDb(),
      root,
      mutate: withMutationScope,
      changed: broadcastSyncAction,
    };
    for await (const entry of scanLibrary(root)) {
      await reconcileSaveRecord(runtime, entry);
    }
  });
}

export async function applyLibraryChanges(
  runtime: LibraryScanRuntime,
  changes: LibraryChanges,
): Promise<number> {
  const { db, root } = runtime;
  const ids = new Set(changes.saves);
  if (changes.organization) {
    const action = await runtime.mutate(async () => {
      if (!reloadOrganizationBundle(db, root)) return null;
      return (
        db
          .insert(syncActions)
          .values({
            modelName: "folder",
            modelId: "organization",
            action: "U",
            data: null,
            actor: "system",
            actorReason: SCAN_REASON,
          })
          .returning()
          .all()[0] ?? null
      );
    });
    if (action) {
      runtime.changed(action);
      for (const id of savesAwaitingFolders(db)) ids.add(id);
    }
  }
  return reconcileSavesIndex(runtime, ids);
}

export interface LibraryScanRuntime {
  db: Db;
  root: string;
  mutate<T>(operation: () => Promise<T>): Promise<T>;
  changed(action: SyncAction): void;
}

export async function reconcileLibraryIndex(
  runtime: LibraryScanRuntime,
): Promise<{
  updated: number;
  total: number;
  missingFiles: Array<MissingOriginal>;
}> {
  let updated = 0;
  let total = 0;

  for await (const entry of scanLibrary(runtime.root)) {
    total++;
    if (await reconcileSaveRecord(runtime, entry)) updated++;
  }

  const retired = await markRowsWithMissingOriginals(runtime);
  updated += retired.updated;
  log.info(
    `[pond scan] updated=${updated} total=${total} missing=${retired.missingFiles.length}`,
  );
  return { updated, total, missingFiles: retired.missingFiles };
}

/** Reconciles only the named Saves, for records that changed on disk while Pond runs. */
async function reconcileSavesIndex(
  runtime: LibraryScanRuntime,
  ids: Iterable<string>,
): Promise<number> {
  let updated = 0;
  for (const id of ids) {
    const entry = await statSaveRecord(runtime.root, id);
    if (entry) {
      if (await reconcileSaveRecord(runtime, entry)) updated++;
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

async function reconcileSaveRecord(
  runtime: LibraryScanRuntime,
  entry: SaveRecordStat,
): Promise<boolean> {
  const { db, root } = runtime;
  const { id } = entry;
  const path = infoPath(root, id);
  return runtime.mutate(async () => {
    const stamp = db
      .select()
      .from(libraryScan)
      .where(eq(libraryScan.itemId, id))
      .get();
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
      const scanned = restoreCompleteStatus(
        updateSet,
        prior?.status === "failed" && present && !hasUnfinishedTasks(db, id),
      );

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
              action: prior ? "U" : "I",
              data: prior ? scanned : insertValues,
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

/** Indexed saves whose directories left with a moved library are not visited by the disk walk. */
async function markRowsWithMissingOriginals(
  runtime: LibraryScanRuntime,
): Promise<{ updated: number; missingFiles: Array<MissingOriginal> }> {
  const rows = await runtime.db
    .select({
      id: saves.id,
      title: saves.title,
      status: saves.status,
      deletedAt: saves.deletedAt,
      files: saves.files,
    })
    .from(saves);
  const missingFiles: Array<MissingOriginal> = [];
  let updated = 0;
  for (const row of rows) {
    if (row.deletedAt !== null) {
      continue;
    }
    if (row.status !== "complete" && row.status !== "failed") {
      continue;
    }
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
