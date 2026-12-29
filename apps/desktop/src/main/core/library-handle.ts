import {
  constants,
  copyFileSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import type { SyncAction } from "@pond/schema/db";
import Database from "better-sqlite3";
import { wrapSqlite } from "../database/client";
import type { Db } from "../database/client";
import { guestLibrary } from "../database/guest";
import { openLibraryIndex } from "../database/lifecycle";
import { registerPondFunctions } from "../database/pond-schema";
import { libraryPaths } from "../paths";
import type { PondPaths } from "../paths";
import { isProcessAlive } from "../single-instance";
import { mutationsSettled } from "./executor";
import { holderFile, holdLibrary, LibraryTakenError } from "./library-holder";
import type { LibraryHolder, LibraryHost } from "./library-holder";
import { loadSqliteVec } from "./vec-index";

/**
 * One Library on this computer, named by its id. Every host of Pond reads and edits a
 * Library through a handle, whether or not a window has that Library open.
 */
export interface LibraryHandle {
  id: string;
  name: string;
  paths: PondPaths;
}

export function libraryHandle(
  appData: string,
  root: string,
  id: string,
  name: string,
): LibraryHandle {
  return { id, name, paths: libraryPaths(appData, root, id) };
}

/**
 * Whether the Library folder changed after the index was last written, as it does when
 * another computer's edits arrive, and a fingerprint of the index files.
 */
function indexState(
  index: string,
  paths: Pick<
    PondPaths,
    "libraryRoot" | "savesDir" | "trashDir" | "libraryMetadata"
  >,
) {
  const dbStat = statSync(index, { throwIfNoEntry: false });
  const walStat = statSync(index + "-wal", { throwIfNoEntry: false });
  const lastWrite = Math.max(
    dbStat?.mtimeMs ?? 0,
    walStat?.size ? walStat.mtimeMs : 0,
  );
  const version = JSON.stringify([
    dbStat?.size,
    dbStat?.mtimeMs,
    walStat?.size,
    walStat?.mtimeMs,
  ]);
  const stale =
    !dbStat?.size ||
    [
      paths.libraryRoot,
      paths.savesDir,
      paths.trashDir,
      paths.libraryMetadata,
    ].some(
      (file) =>
        (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > lastWrite,
    );
  return { dbStat, walStat, version, stale };
}

export type LibraryEdit<T> =
  | { ok: true; value: T }
  /** Another process on this computer is editing the Library and outlasted the wait. */
  | { ok: false; reason: "held"; by: LibraryHolder }
  /** The Library folder changed after the index, so the index can't be trusted for a write. */
  | { ok: false; reason: "stale" }
  /** Pond's window or server took the Library during the edit and undid it. */
  | { ok: false; reason: "taken" };

/**
 * Runs `run` as the one process editing this Library on this computer: holds the Library,
 * opens its index, and closes both once every write `run` queued has finished. Inside
 * `run`, `getDb()`, `resolvePaths()` and prefs answer for this Library. It starts none of
 * the Library's background work. Errors from `run` are thrown, unless the Library was taken.
 */
export async function editLibrary<T>(
  library: LibraryHandle,
  {
    host = "agent",
    waitMs = 0,
    onSyncAction,
  }: {
    host?: LibraryHost;
    waitMs?: number;
    /** Told of each change the edit makes, once it is committed. The open Library's window and listeners never are. */
    onSyncAction?: (action: SyncAction) => void;
  },
  run: (db: Db) => Promise<T>,
): Promise<LibraryEdit<T>> {
  const { paths } = library;
  const hold = await holdLibrary(holderFile(paths), host, { waitMs });
  if (!hold.held) return { ok: false, reason: "held", by: hold.by };
  try {
    if (indexState(paths.indexDb, paths).stale)
      return { ok: false, reason: "stale" };
    const { db } = await openLibraryIndex(paths, { recover: true });
    try {
      const value = await guestLibrary.run(
        {
          paths,
          db,
          library: { id: library.id, name: library.name },
          lost: hold.lost,
          onSyncAction,
        },
        async () => {
          try {
            return await run(db);
          } finally {
            await mutationsSettled();
          }
        },
      );
      return { ok: true, value };
    } finally {
      db.$raw.close();
    }
  } catch (error) {
    if (error instanceof LibraryTakenError || hold.lost())
      return { ok: false, reason: "taken" };
    throw error;
  } finally {
    hold.release();
  }
}

interface Snapshot {
  dir: string;
  version: string;
  readers: number;
  /** When a read last used it. */
  usedAt: number;
}

/** A copy nobody has read for this long is dropped; the next read copies the index again. */
const SNAPSHOT_IDLE_MS = 10 * 60_000;
let idleSweep: NodeJS.Timeout | undefined;

const snapshots = new Map<string, Snapshot>();
const roots = new Map<string, string>();

function snapshotRoot(cache: string) {
  const existing = roots.get(cache);
  if (existing) return existing;
  /** Other hosts may still be reading their own snapshots. */
  for (const name of readdirSync(cache)) {
    const owner = /^mcp-index-(\d+)-[a-zA-Z0-9]{6}$/.exec(name);
    if (owner && !isProcessAlive(Number(owner[1])))
      rmSync(join(cache, name), { recursive: true, force: true });
  }
  const root = mkdtempSync(join(cache, `mcp-index-${process.pid}-`));
  roots.set(cache, root);
  process.once("exit", () => rmSync(root, { recursive: true, force: true }));
  return root;
}

function discard(index: string, snapshot: Snapshot) {
  if (snapshots.get(index) === snapshot) snapshots.delete(index);
  if (!snapshot.readers) rmSync(snapshot.dir, { recursive: true, force: true });
}

/**
 * Drops the copies no read has used for a while, so a process that stays open for days,
 * as the app does, doesn't keep one for every Library it was ever asked about.
 */
export function forgetIdleSnapshots(now = Date.now()): void {
  for (const [index, snapshot] of snapshots) {
    if (!snapshot.readers && now - snapshot.usedAt >= SNAPSHOT_IDLE_MS)
      discard(index, snapshot);
  }
  if (!snapshots.size && idleSweep) {
    clearInterval(idleSweep);
    idleSweep = undefined;
  }
}

/** Drops the private copy of this Library's index, once its readers finish. The next read copies it again. */
export function forgetLibrarySnapshot(paths: Pick<PondPaths, "indexDb">): void {
  const snapshot = snapshots.get(paths.indexDb);
  if (snapshot) discard(paths.indexDb, snapshot);
}

export type LibraryRead<T> =
  | { ok: true; value: T }
  /** The Library folder changed after the index, or the index can't be read. */
  | { ok: false; reason: "stale" }
  /** The index was written during the copy. */
  | { ok: false; reason: "busy" }
  /** The index couldn't be copied. */
  | { ok: false; reason: "unavailable" };

/**
 * Runs `run` against a private, read-only copy of this Library's index, so a read needs
 * no hold and never waits for whoever is editing. Reads of an unchanged index share one copy.
 */
export async function readLibrary<T>(
  library: LibraryHandle,
  run: (db: Db) => T | Promise<T>,
): Promise<LibraryRead<T>> {
  const { paths } = library;
  const index = paths.indexDb;
  const wal = index + "-wal";
  const { dbStat, walStat, version, stale } = indexState(index, paths);
  let snapshot = snapshots.get(index);
  if (snapshot && (stale || snapshot.version !== version)) {
    discard(index, snapshot);
    snapshot = undefined;
  }
  if (stale) return { ok: false, reason: "stale" };

  /** SQLite can create shared memory even for a readonly WAL connection. Keep recovery and sidecars private. */
  const dir =
    snapshot?.dir ?? mkdtempSync(join(snapshotRoot(paths.cache), "read-"));
  const copy = join(dir, "index.db");
  if (!snapshot) {
    try {
      copyFileSync(index, copy, constants.COPYFILE_FICLONE);
      if (walStat?.size)
        copyFileSync(wal, copy + "-wal", constants.COPYFILE_FICLONE);
      if (
        statSync(index).ctimeMs !== dbStat?.ctimeMs ||
        statSync(wal, { throwIfNoEntry: false })?.ctimeMs !== walStat?.ctimeMs
      ) {
        rmSync(dir, { recursive: true, force: true });
        return { ok: false, reason: "busy" };
      }
    } catch {
      rmSync(dir, { recursive: true, force: true });
      return { ok: false, reason: "unavailable" };
    }
    snapshot = { dir, version, readers: 0, usedAt: Date.now() };
    snapshots.set(index, snapshot);
    idleSweep ??= setInterval(forgetIdleSnapshots, SNAPSHOT_IDLE_MS).unref();
  }
  snapshot.readers++;
  let sqlite: Database.Database | undefined;
  try {
    try {
      sqlite = new Database(copy, { readonly: true, fileMustExist: true });
      registerPondFunctions(sqlite);
      loadSqliteVec(sqlite);
      sqlite.prepare("SELECT id, inbox_state FROM saves LIMIT 0").all();
    } catch {
      discard(index, snapshot);
      return { ok: false, reason: "stale" };
    }
    const db = wrapSqlite(sqlite);
    const value = await guestLibrary.run(
      { paths, db, library: { id: library.id, name: library.name } },
      () => run(db),
    );
    return { ok: true, value };
  } finally {
    sqlite?.close();
    snapshot.readers--;
    snapshot.usedAt = Date.now();
    if (snapshots.get(index) !== snapshot) discard(index, snapshot);
  }
}
