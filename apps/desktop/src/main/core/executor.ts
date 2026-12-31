import { lstat, rm } from "node:fs/promises";
import { join } from "node:path";
import type { NewSave, SyncAction, Tag } from "@pond/schema/db";
import {
  folders as foldersTable,
  savedViews as savedViewsTable,
  saveFolders as saveFoldersTable,
  saves as savesTable,
  syncActions as syncActionsTable,
  tagGroupMembers as tagGroupMembersTable,
  tagGroups as tagGroupsTable,
  tags as tagsTable,
} from "@pond/schema/db";
import type { SyncActionPayload, Transaction, TxMeta } from "@pond/schema/tx";
import { and, eq, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import { ulid } from "ulid";
import { IPC } from "../../shared/constants";
import { isLockedNote, withoutNoteText } from "../../shared/locked-note";
import { guestLibrary, visitedLibrary } from "../database/guest";
import { besideLibrary, getDb, setWriteScope } from "../db";
import type { Db } from "../db";
import { toWireSyncAction } from "../ipc/wire";
import { broadcast } from "../lib/broadcast";
import {
  patchSaveFiles,
  removeSave,
  setSaveDeleted,
  writeSaveFiles,
} from "../lib/library";
import { isSamePath } from "../lib/path-identity";
import { withRawSlim } from "../lib/raw-slim";
import { renameWithRetry } from "../lib/rename-retry";
import { libraryRoot, saveDir } from "../paths";
import { BatchRecoveryError, runRecoverableBatch } from "./batch-journal";
import {
  rememberDeletedSource,
  remembersDeletedSource,
} from "./deleted-sources";
import { syncDeletedSources } from "./deleted-sources-bundle";
import {
  EMBEDDING_INPUT_FIELDS,
  withEmbeddingInputCheck,
} from "./embedding-input";
import { patchTouchesEnrichment } from "./enrichment-fields";
import { writeEnrichmentSidecar } from "./enrichment-sidecar";
import { withFileLock } from "./file-lock";
import {
  replaceFolderMemberships,
  writeFolderMemberships,
} from "./folder-transaction";
import { LibraryTakenError, writeLockFile } from "./library-holder";
import { createMutationQueue } from "./mutation-queue";
import { libraryStillOpen } from "./open-library";
import {
  liftOrphans,
  organizationFile,
  reloadOrganizationBundle,
  writeOrganizationBundle,
} from "./organization-bundle";
import { copyLibraryMediaFile } from "./storage/library-media-storage";
import {
  forgetTagsText,
  isTagModel,
  reloadTagsWithActions,
  writeTagsBundle,
} from "./tags-bundle";
import { setUserTitleLock } from "./user-metadata";
import { syncWrittenVectors } from "./vec-index";

interface ExecuteOptions {
  silent?: boolean;
  /** Writes index rows that must commit together with the batch. */
  alongside?: (sqlite: Db["$raw"]) => void;
}

type TagRow = Tag;

function dataForSyncAction(tx: Transaction): SyncActionPayload {
  if ("data" in tx) return tx.data;
  if ("patch" in tx) return tx.patch;
  switch (tx.kind) {
    case "trash":
      return { deletedAt: new Date() };
    case "untrash":
      return { deletedAt: null };
    default:
      return null;
  }
}

function toActionKind(tx: Transaction): "I" | "U" | "D" | "A" {
  switch (tx.kind) {
    case "create":
      return "I";
    case "update":
      return "U";
    case "delete":
    case "purge":
      return "D";
    case "trash":
    case "untrash":
      return "A";
  }
}

function resolveActor(meta: TxMeta | undefined) {
  return {
    actor: meta?.actor ?? "user",
    reason: meta?.actorReason ?? null,
  };
}

/**
 * Queued Saves exist in SQLite before workers materialize their info directory.
 * @remarks Workers write the info file from the full row and skip locked titles, so these fields survive the harvest.
 */
function canPersistBeforeMaterialization(patch: Partial<NewSave>): boolean {
  const {
    createdAt: _createdAt,
    favorite: _favorite,
    inboxState: _inboxState,
    inboxUntil: _inboxUntil,
    listKinds: _listKinds,
    notes: _notes,
    rating: _rating,
    savedAt: _savedAt,
    tags: _tags,
    title: _title,
    ...materializedFields
  } = patch;
  return Object.keys(materializedFields).length === 0;
}

const shownQueue = createMutationQueue();
/**
 * A Library a second window has open writes through a queue of its own. A switch in the
 * first window suspends that window's writes, and must not refuse an edit in the other.
 */
const besideQueues = new Map<string, ReturnType<typeof createMutationQueue>>();

function mutationQueue(): ReturnType<typeof createMutationQueue> {
  const visited = visitedLibrary();
  if (!visited || !besideLibrary(visited.library.id)) return shownQueue;
  const known = besideQueues.get(visited.library.id);
  if (known) return known;
  const queue = createMutationQueue();
  besideQueues.set(visited.library.id, queue);
  return queue;
}
const blockedLibraries = new Map<string, Error>();

export interface TrashIngestChange {
  trashedIds: ReadonlyArray<string>;
  restoredIds: ReadonlyArray<string>;
}

type TrashIngestHandler = (change: TrashIngestChange) => Promise<void>;

let onTrashIngest: TrashIngestHandler | null = null;

export function registerTrashIngestHandler(handler: TrashIngestHandler): void {
  onTrashIngest = handler;
}

function trashIngestChange(
  transactions: ReadonlyArray<Transaction>,
): TrashIngestChange | null {
  const kindById = new Map<string, "trash" | "untrash">();
  for (const tx of transactions) {
    if (tx.model !== "save") {
      continue;
    }
    if (tx.kind === "trash" || tx.kind === "untrash") {
      kindById.set(tx.id, tx.kind);
    }
  }
  if (kindById.size === 0) {
    return null;
  }
  const trashedIds: Array<string> = [];
  const restoredIds: Array<string> = [];
  for (const [id, kind] of kindById) {
    if (kind === "trash") trashedIds.push(id);
    else restoredIds.push(id);
  }
  return { trashedIds, restoredIds };
}

export function withMutationScope<T>(operation: () => Promise<T>): Promise<T> {
  return mutationQueue().run(async () => {
    const blocked = blockedLibraries.get(libraryRoot());
    if (blocked) throw blocked;
    return operation();
  });
}
/** Resolves once the mutations already queued have finished, including what each records after its commit. */
setWriteScope((run) => withMutationScope(run));

export function mutationsSettled(): Promise<void> {
  return mutationQueue().idle();
}
export async function suspendMutations(): Promise<void> {
  await shownQueue.suspend();
}

export function resumeMutations(): void {
  shownQueue.resume();
}

export async function executeTransaction(
  tx: Transaction,
  opts: ExecuteOptions = {},
): Promise<SyncAction> {
  const [action] = await executeBatch([tx], opts);
  if (!action) throw new Error("The transaction produced no sync action.");
  return action;
}

export function executeBatch(
  txs: Array<Transaction>,
  opts: ExecuteOptions = {},
): Promise<Array<SyncAction>> {
  return withMutationScope(() => executeSerializedBatch(txs, opts));
}

/**
 * A locked Note takes no readable text, even from Undo or Redo of a change
 * made before the lock. The rest of the change still applies.
 */
function withoutLockedText(db: Db, tx: Transaction): Array<Transaction> {
  if (tx.model !== "save" || tx.kind !== "update") return [tx];
  const patch = withoutNoteText(tx.patch);
  if (Object.keys(patch).length === Object.keys(tx.patch).length) return [tx];
  const row = db
    .select({ files: savesTable.files })
    .from(savesTable)
    .where(eq(savesTable.id, tx.id))
    .get();
  if (!row || !isLockedNote(row)) return [tx];
  return Object.keys(patch).length > 0 ? [{ ...tx, patch }] : [];
}

/** A long bulk edit keeps the write lock fresh, so the process taking the Library doesn't read it as abandoned. */
const WRITE_LOCK_HEARTBEAT_MS = 5000;

/**
 * A process that only visits a Library writes its files with the Library's write lock held.
 * The process that takes the Library waits for that lock before it undoes the visitor's
 * write, so no file lands after the undo. The process that keeps a Library needs no lock.
 */
async function whileWriting<T>(write: () => Promise<T>): Promise<T> {
  const guest = guestLibrary.getStore();
  if (!guest?.lost) return write();
  const result = await withFileLock(writeLockFile(guest.paths), write, {
    heartbeatMs: WRITE_LOCK_HEARTBEAT_MS,
  });
  /** Only the process that took the Library holds this lock for long. */
  if (!result.locked) throw new LibraryTakenError();
  return result.value;
}

async function executeSerializedBatch(
  txs: Array<Transaction>,
  opts: ExecuteOptions = {},
): Promise<Array<SyncAction>> {
  if (txs.length === 0) {
    return [];
  }
  const root = libraryRoot();
  const blocked = blockedLibraries.get(root);
  if (blocked) throw blocked;
  const batchId = ulid();
  const db = await getDb();
  const raw = db.$raw;

  const withBatch = txs
    .flatMap((tx) => withoutLockedText(db, tx))
    .map((tx) => ({ ...tx, meta: { ...tx.meta, batchId } }));
  if (withBatch.length === 0) return [];

  const editsTags = withBatch.some((tx) => isTagModel(tx.model));
  const editsOrganization = withBatch.some(
    (tx) => tx.model === "folder" || tx.model === "saved_view",
  );
  let organizationReloads: Array<SyncAction> = [];
  let tagReloads: Array<SyncAction> = [];

  const actions = await whileWriting(() =>
    runRecoverableBatch({
      root,
      batchId,
      transactions: withBatch,
      async applyDisk(transaction) {
        if (!libraryStillOpen() || libraryRoot() !== root) {
          throw new Error("The active library changed during a write.");
        }
        /** Pond took this Library and has undone this write's files, so writing more would leave them changed with no journal to undo them. */
        if (guestLibrary.getStore()?.lost?.()) throw new LibraryTakenError();
        await applyToDisk(transaction);
      },
      afterCleanup: () => {
        raw
          .prepare("DELETE FROM mutation_commits WHERE batch_id = ?")
          .run(batchId);
      },
      onCleanupError: (error) =>
        log.warn("[pond executor] journal cleanup deferred", error),
      /** Takes the write lock first, so `tags.json` can't fall behind a commit from another Pond process. */
      commitIndex: () =>
        raw
          .transaction(() => {
            /** Checked with the write lock held: the app waited, then took this Library, and now owns its files. */
            if (guestLibrary.getStore()?.lost?.()) {
              throw new LibraryTakenError();
            }
            /** This batch rewrites these files from the index, which would drop another Mac's edit that isn't applied yet. */
            if (editsOrganization) {
              organizationReloads = reloadOrganizationBundle(
                db,
                root,
                "library-scan",
              );
            }
            if (editsTags) {
              tagReloads = reloadTagsWithActions(db, root, "library-scan");
            }
            const statements = prepareSaveStatements(db);
            const applied = withBatch.map((tx) => {
              const checked = withStaleEmbeddingCleared(statements, tx);
              applyToIndex(db, statements, checked);
              return checked;
            });
            const out = recordSyncActions(db, batchId, applied);
            opts.alongside?.(raw);
            if (editsOrganization) {
              if (organizationReloads.length > 0) liftOrphans(db);
              writeOrganizationBundle(db, root);
            }
            if (editsTags) writeTagsBundle(db, root);
            raw
              .prepare("INSERT INTO mutation_commits (batch_id) VALUES (?)")
              .run(batchId);
            return out;
          })
          .immediate(),
    }),
  ).catch((cause: unknown) => {
    if (editsOrganization) organizationFile.forget(db, root);
    if (editsTags) forgetTagsText(db, root);
    /** After a takeover the journal is Pond's to undo, so its absence here is no reason to refuse later edits. */
    if (
      cause instanceof BatchRecoveryError &&
      !guestLibrary.getStore()?.lost?.()
    ) {
      blockedLibraries.set(root, cause);
    }
    throw cause;
  });

  if (withBatch.some(removesSave)) syncDeletedSources(db, root);

  for (const action of [...organizationReloads, ...tagReloads]) {
    broadcastSyncAction(action);
  }
  if (!opts.silent) {
    for (let i = 0; i < actions.length; i += 1) {
      const action = actions[i];
      if (action && !withBatch[i]?.meta?.silent) broadcastSyncAction(action);
    }
  }
  const ingestChange = trashIngestChange(withBatch);
  if (ingestChange && onTrashIngest) await onTrashIngest(ingestChange);
  return actions;
}

function removesSave(tx: Transaction): boolean {
  return tx.model === "save" && (tx.kind === "delete" || tx.kind === "purge");
}

async function applyToDisk(tx: Transaction): Promise<void> {
  if (tx.model === "save_folder") {
    await writeFolderMemberships(tx.id, tx.patch.folderIds);
    return;
  }
  if (tx.model !== "save") return;
  switch (tx.kind) {
    case "create": {
      await writeSaveFiles(tx.id, tx.data, tx.files ?? []);
      return;
    }
    case "update": {
      for (const file of tx.fileRenames ?? []) {
        const source = joinSaveFile(tx.id, file.from);
        const destination = joinSaveFile(tx.id, file.to);
        const destinationExists = await lstat(destination).then(
          () => true,
          (cause: unknown) => {
            if (
              cause instanceof Error &&
              "code" in cause &&
              cause.code === "ENOENT"
            ) {
              return false;
            }
            throw cause;
          },
        );
        const caseOnlyRename =
          process.platform === "win32" && isSamePath(source, destination);
        if (destinationExists && !caseOnlyRename) {
          throw new Error(`A file named ${file.to} already exists.`);
        }
        await renameWithRetry(source, destination);
      }
      for (const file of tx.fileMoves ?? []) {
        await moveIntoSave(file.sourcePath, joinSaveFile(tx.id, file.filename));
      }
      /** SAFETY: `Partial<NewSave>` and `Partial<Save>` differ only in timestamp nullability, which `patchSaveFiles` writes back unchanged. */
      const patched = await patchSaveFiles(
        tx.id,
        tx.patch ?? {},
        tx.files ?? [],
      );
      if (patched) {
        if (patchTouchesEnrichment(tx.patch)) {
          const db = await getDb();
          const row = db
            .select()
            .from(savesTable)
            .where(eq(savesTable.id, tx.id))
            .get();
          if (!row) throw new Error("The Save no longer exists.");
          await writeEnrichmentSidecar(
            { ...row, ...tx.patch },
            libraryRoot(),
            true,
          );
        }
        if (tx.titleLock) setUserTitleLock(tx.id, tx.titleLock.after);
        return;
      }

      const db = await getDb();
      const rows = await db
        .select()
        .from(savesTable)
        .where(eq(savesTable.id, tx.id));
      const current = rows[0];
      if (!current) {
        log.warn(
          "[pond executor] update for unknown item (no DB row either)",
          tx.id,
        );
        throw new Error("The Save no longer exists.");
      }

      if (
        current.status === "ingesting" &&
        current.files.length === 0 &&
        canPersistBeforeMaterialization(tx.patch)
      ) {
        if (tx.titleLock) setUserTitleLock(tx.id, tx.titleLock.after);
        return;
      }

      if (tx.files && tx.files.length > 0) {
        /** SAFETY: `current` is a full row from the DB; the patch only narrows its columns. */
        const merged = { ...current, ...tx.patch };
        log.info(
          "[pond executor] healing orphan: rebuilding items dir",
          tx.id,
          tx.files.map((f) => f.filename),
        );
        await writeSaveFiles(tx.id, merged, tx.files);
        if (tx.titleLock) setUserTitleLock(tx.id, tx.titleLock.after);
        return;
      }
      throw new Error(
        `Save metadata could not be read for ${tx.id}. Restore its metadata before editing.`,
      );
    }
    case "delete":
    case "purge":
      await removeSave(tx.id);
      return;
    case "trash":
      await setSaveDeleted(tx.id, new Date());
      return;
    case "untrash":
      await setSaveDeleted(tx.id, null);
      return;
  }
}

/** Temp files can sit on another volume than the Library, where rename fails with EXDEV. */
async function moveIntoSave(
  source: string,
  destination: string,
): Promise<void> {
  try {
    await renameWithRetry(source, destination);
    return;
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "EXDEV")
    ) {
      throw error;
    }
  }
  const staged = `${destination}.pond-move`;
  try {
    await copyLibraryMediaFile(source, staged);
    await renameWithRetry(staged, destination);
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  }
  await rm(source, { force: true });
}

function joinSaveFile(id: string, filename: string): string {
  if (
    !filename ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename === "." ||
    filename === ".."
  ) {
    throw new Error("Invalid Save filename.");
  }
  return join(saveDir(id), filename);
}

/** Few enough that one insert stays under SQLite's limit on bound values. */
const ACTIONS_PER_INSERT = 500;

/** Adds one sync action per transaction, in the same order. */
function recordSyncActions(
  db: Db,
  batchId: string,
  transactions: ReadonlyArray<Transaction>,
): Array<SyncAction> {
  const actions: Array<SyncAction> = [];
  for (let at = 0; at < transactions.length; at += ACTIONS_PER_INSERT) {
    const inserted = db
      .insert(syncActionsTable)
      .values(
        transactions.slice(at, at + ACTIONS_PER_INSERT).map((tx) => ({
          batchId,
          modelName: tx.model,
          modelId: tx.id,
          action: toActionKind(tx),
          data: dataForSyncAction(tx),
          prevData: "before" in tx ? tx.before : null,
          actor: resolveActor(tx.meta).actor,
          actorReason: resolveActor(tx.meta).reason,
        })),
      )
      .returning()
      .all();
    /** SQLite doesn't promise the order of returned rows. */
    actions.push(...inserted.sort((left, right) => left.id - right.id));
  }
  if (actions.length !== transactions.length) {
    throw new Error("sync_actions insert returned too few rows");
  }
  return actions;
}

/** The statements a batch repeats for every Save. Building one takes longer than running it. */
function prepareSaveStatements(db: Db) {
  const thisSave = eq(savesTable.id, sql.placeholder("id"));
  return {
    read: db.select().from(savesTable).where(thisSave).prepare(),
    trash: db
      .update(savesTable)
      .set({ deletedAt: new Date() })
      .where(thisSave)
      .prepare(),
    untrash: db
      .update(savesTable)
      .set({ deletedAt: null })
      .where(thisSave)
      .prepare(),
  };
}

/** An edit to text a Save was embedded from clears its recorded input in the same action, so the renderer embeds it again. */
function withStaleEmbeddingCleared(
  statements: ReturnType<typeof prepareSaveStatements>,
  tx: Transaction,
): Transaction {
  if (tx.model !== "save" || tx.kind !== "update") return tx;
  if (!EMBEDDING_INPUT_FIELDS.some((field) => tx.patch[field] !== undefined)) {
    return tx;
  }
  const current = statements.read.get({ id: tx.id });
  if (!current) return tx;
  return { ...tx, patch: withEmbeddingInputCheck(current, tx.patch) };
}

function applyToIndex(
  db: Db,
  statements: ReturnType<typeof prepareSaveStatements>,
  tx: Transaction,
): void {
  if (tx.model === "save_folder") {
    const current = db
      .select({ folderId: saveFoldersTable.folderId })
      .from(saveFoldersTable)
      .where(eq(saveFoldersTable.saveId, tx.id))
      .all()
      .map((row) => row.folderId)
      .sort();
    if (
      JSON.stringify(current) !==
      JSON.stringify([...new Set(tx.before.folderIds)].sort())
    ) {
      throw new Error("Folder membership changed. Review the operation again.");
    }
    replaceFolderMemberships(db, tx.id, tx.patch.folderIds);
    return;
  }
  if (tx.model === "save") {
    switch (tx.kind) {
      case "create": {
        const values = withRawSlim(tx.data);
        db.insert(savesTable)
          .values(values)
          .onConflictDoUpdate({
            target: [savesTable.source, savesTable.sourceId],
            set: values,
          })
          .run();
        syncWrittenVectors(db.$raw, tx.id, tx.data);
        return;
      }
      case "update": {
        const current = statements.read.get({ id: tx.id });
        if (!current) throw new Error("The Save no longer exists.");
        const entries = Object.entries(current);
        for (const [key, expected] of Object.entries(tx.before)) {
          if (expected === undefined) continue;
          const actual = entries.find(([field]) => field === key)?.[1];
          if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            throw new Error("The Save changed. Review the operation again.");
          }
        }
        db.update(savesTable)
          .set(withRawSlim(tx.patch))
          .where(eq(savesTable.id, tx.id))
          .run();
        syncWrittenVectors(db.$raw, tx.id, tx.patch);
        return;
      }
      case "delete":
      case "purge": {
        if (remembersDeletedSource(tx.before, tx.meta?.actorReason)) {
          rememberDeletedSource(db, tx.before);
        }
        db.delete(savesTable).where(eq(savesTable.id, tx.id)).run();
        return;
      }
      case "trash":
        statements.trash.run({ id: tx.id });
        return;
      case "untrash":
        statements.untrash.run({ id: tx.id });
        return;
    }
  }
  if (tx.model === "tag") {
    switch (tx.kind) {
      case "create":
        db.insert(tagsTable).values(tx.data).onConflictDoNothing().run();
        return;
      case "update":
        db.update(tagsTable).set(tx.patch).where(eq(tagsTable.id, tx.id)).run();
        return;
      case "delete":
        db.delete(tagsTable).where(eq(tagsTable.id, tx.id)).run();
        return;
    }
  }
  if (tx.model === "tag_group") {
    switch (tx.kind) {
      case "create":
        db.insert(tagGroupsTable).values(tx.data).onConflictDoNothing().run();
        return;
      case "update":
        db.update(tagGroupsTable)
          .set(tx.patch)
          .where(eq(tagGroupsTable.id, tx.id))
          .run();
        return;
      case "delete":
        db.delete(tagGroupsTable).where(eq(tagGroupsTable.id, tx.id)).run();
        return;
    }
  }
  if (tx.model === "tag_group_member") {
    switch (tx.kind) {
      case "create":
        db.insert(tagGroupMembersTable)
          .values(tx.data)
          .onConflictDoNothing()
          .run();
        return;
      case "delete":
        db.delete(tagGroupMembersTable)
          .where(
            and(
              eq(tagGroupMembersTable.tagId, tx.before.tagId),
              eq(tagGroupMembersTable.groupId, tx.before.groupId),
            ),
          )
          .run();
        return;
    }
  }
  if (tx.model === "saved_view") {
    switch (tx.kind) {
      case "create":
        db.insert(savedViewsTable).values(tx.data).onConflictDoNothing().run();
        return;
      case "update":
        db.update(savedViewsTable)
          .set(tx.patch)
          .where(eq(savedViewsTable.id, tx.id))
          .run();
        return;
      case "delete":
        db.delete(savedViewsTable).where(eq(savedViewsTable.id, tx.id)).run();
        return;
    }
  }
  if (tx.model === "folder") {
    switch (tx.kind) {
      case "create":
        db.insert(foldersTable).values(tx.data).onConflictDoNothing().run();
        return;
      case "update":
        db.update(foldersTable)
          .set(tx.patch)
          .where(eq(foldersTable.id, tx.id))
          .run();
        return;
      case "delete":
        db.delete(foldersTable).where(eq(foldersTable.id, tx.id)).run();
        return;
    }
  }
}

type SyncActionListener = (action: SyncAction) => void;
const syncActionListeners = new Set<SyncActionListener>();

export function registerSyncActionListener(fn: SyncActionListener): () => void {
  syncActionListeners.add(fn);
  return () => syncActionListeners.delete(fn);
}

export function broadcastSyncAction(action: SyncAction): void {
  const guest = visitedLibrary();
  /** Listeners work on the open Library: Rules and the workers would look this Save up there. */
  if (guest) {
    /** The change is committed by now, so a listener that throws must not fail the edit. */
    try {
      guest.onSyncAction?.(action);
    } catch (error) {
      log.warn("[pond executor] a visited Library's listener threw", error);
    }
    /** Reaches the windows that show this Library beside the first one, if any do. */
    broadcast(IPC.syncAction, toWireSyncAction(action));
    return;
  }
  broadcast(IPC.syncAction, toWireSyncAction(action));
  for (const fn of syncActionListeners) {
    try {
      fn(action);
    } catch (error) {
      log.warn("[pond executor] sync listener threw", error);
    }
  }
}

void ((): Array<TagRow> => []);
