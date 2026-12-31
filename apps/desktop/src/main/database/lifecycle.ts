import { existsSync } from "node:fs";
import type Database from "better-sqlite3";
import log from "electron-log/main.js";
import { recoverBatchJournal } from "../core/batch-journal";
import { syncDeletedSources } from "../core/deleted-sources-bundle";
import { dismissalsFile, readDismissals } from "../core/duplicates/dismissals";
import { withFileLock } from "../core/file-lock";
import { backfillFontActivationIndex } from "../core/font-activation";
import { holderFile, holdLibrary, writeLockFile } from "../core/library-holder";
import type { LibraryHold, LibraryHost } from "../core/library-holder";
import { hydrateOrganizationBundle } from "../core/organization-bundle";
import { syncSeparateRelations } from "../core/relations/save-relations";
import { trimSyncActions } from "../core/sync-actions-ring";
import { hydrateTagsBundle } from "../core/tags-bundle";
import { backfillVecBatch, pruneStaleVecRows } from "../core/vec-index";
import { libraryNameFromPath, readOrCreateLibraryId } from "../lib/library-id";
import { pinOpenLibrary } from "../lib/library-placement";
import { labelWork } from "../lib/main-thread-work";
import { resolvePaths } from "../paths";
import type { PondPaths } from "../paths";
import { markStartup } from "../startup-timing";
import { GLOBAL_CACHE_KIB, openSqlite, wrapSqlite } from "./client";
import type { Db } from "./client";
import { awaitsLibrary, guestLibrary, outsideLibrary } from "./guest";
import { migrateGlobal } from "./migrations";
import { initializePondSchema } from "./pond-schema";
import { reclaimFreePages } from "./vacuum";

type Held = Extract<LibraryHold, { held: true }>;

/**
 * A Library this process has open: where its files are, its index and, where this process
 * keeps it, its hold. The entry stays the same object for as long as the Library is open,
 * and only its hold changes, when the Library is taken back.
 */
interface OpenLibraryEntry {
  readonly paths: PondPaths;
  readonly db: Db;
  hold: Held | null;
}

/** Every Library open in this process, by id. */
const openLibraries = new Map<string, OpenLibraryEntry>();
/** The Library that code with no Library of its own works on: the one the window shows. */
let primary: OpenLibraryEntry | null = null;
let cachedGlobal: Db | null = null;
let pondDbInflight: Promise<Db> | null = null;

export async function getGlobalDb(): Promise<Db> {
  if (cachedGlobal) return cachedGlobal;
  const paths = resolvePaths();
  log.info("[pond db] opening global", paths.globalDb);
  const sqlite = openSqlite(paths.globalDb, GLOBAL_CACHE_KIB);
  migrateGlobal(sqlite);
  cachedGlobal = wrapSqlite(sqlite);
  return cachedGlobal;
}

export async function getDb(): Promise<Db> {
  const guest = guestLibrary.getStore();
  if (guest) return guest.db;
  if (host === "app" && !awaitsLibrary()) throw unplacedRead();
  return shownDb();
}

/** The index of the Library this process shows, opened first if need be. */
function shownDb(): Promise<Db> {
  if (primary) return Promise.resolve(primary.db);
  if (pondDbInflight) return pondDbInflight;

  pondDbInflight = labelWork("library:open", openPondDb).finally(() => {
    pondDbInflight = null;
  });
  return pondDbInflight;
}

/** Each place in the app that read the index with no Library of its own, by where it was called from. */
const unplacedReads = new Map<string, number>();
const UNPLACED_READ_FRAMES = 4;

/** A read of the index the app made from outside any Library. */
export class UnplacedLibraryReadError extends Error {
  constructor() {
    super("Pond couldn't tell which Library this was for.");
    this.name = "UnplacedLibraryReadError";
  }
}

/**
 * The app runs its work inside a Library: a window's call, a request, a scheduled job and
 * a Library's background work each enter one. A read from outside is a caller that was
 * missed, and it is refused: answering it from whichever Library is shown would read or
 * edit the wrong one as soon as two can be open. Each caller is logged once, with where
 * it came from.
 *
 * An agent's MCP server and `Pond --server` open one Library for their whole life and
 * never show a second, so "the Library this process has open" is exact there, and their
 * reads are answered from it.
 */
function unplacedRead(): UnplacedLibraryReadError {
  const error = new UnplacedLibraryReadError();
  const site = callerOutsideTheIndex(error.stack);
  /** Two callers can share their first frame, so the whole trail names one. */
  const key = site.join(" < ");
  const seen = unplacedReads.get(key);
  unplacedReads.set(key, (seen ?? 0) + 1);
  if (seen === undefined) {
    log.error("[pond library] read with no Library of its own", site);
  }
  return error;
}

/**
 * The frames of a stack that lie outside this file. A frame names a function, a file and a
 * line of Pond's own code: never a Library, a path in one, or anything a Save holds.
 */
function callerOutsideTheIndex(stack: string | undefined): Array<string> {
  const frames = (stack ?? "")
    .split("\n")
    .slice(1)
    .map((frame) => frame.trim().replace(/^at /, ""))
    .filter(
      (frame) =>
        frame.length > 0 &&
        !frame.includes("database/lifecycle.ts") &&
        !frame.includes("unplacedRead") &&
        !frame.includes("UnplacedLibraryReadError") &&
        !frame.startsWith("getDb ") &&
        !frame.includes("node:internal"),
    )
    .map(withoutFolders);
  /** A built app's files have generated names, so a trail runs on until it reaches a function with a name. */
  const named = frames.findIndex((frame) => frame.includes(" ("));
  return frames.slice(0, Math.max(UNPLACED_READ_FRAMES, named + 1));
}

/** A frame with its file's name and line only, so the log never carries a folder on this computer. */
function withoutFolders(frame: string): string {
  return frame.replaceAll(/(?:file:\/\/)?[^\s()]*[\\/]/g, "");
}

/** Where the app has read the index with no Library of its own, and how often. */
export function unplacedLibraryReads(): Array<{ site: string; count: number }> {
  return [...unplacedReads].map(([site, count]) => ({ site, count }));
}

/** The first window was asked to show a Library a second window already has open. */
export class LibraryOpenBesideError extends Error {
  constructor() {
    super("This Library is open in another window.");
    this.name = "LibraryOpenBesideError";
  }
}

/** How long the app waits for an agent's edit on the Library it is opening, before taking the Library anyway. */
const HOLDER_WAIT_MS = 15_000;

let host: LibraryHost = "agent";
let holderWaitMs = HOLDER_WAIT_MS;
/** How long the app waits for the holder it took the Library from to finish the file it is writing. The app must open even if that write hangs. */
const TAKEN_WRITE_WAIT_MS = 10_000;
let takenWriteWaitMs = TAKEN_WRITE_WAIT_MS;
/** How often a host that keeps a Library checks that the Library is still its own. */
const RETAKE_MS = 2000;

let retakeTimer: NodeJS.Timeout | undefined;
/** The Libraries being taken back now, so two checks never take the same one twice. */
const retaking = new Set<OpenLibraryEntry>();

/**
 * The app's window and `Pond --server` keep the Library they open, so every other
 * process on this computer hands its edits to them. An agent's MCP server only
 * visits: it holds a Library for the length of one edit.
 */
export function setLibraryHost(
  value: LibraryHost,
  waitMs = HOLDER_WAIT_MS,
  writeWaitMs = TAKEN_WRITE_WAIT_MS,
): void {
  host = value;
  holderWaitMs = waitMs;
  takenWriteWaitMs = writeWaitMs;
}

/** What this process is to the Libraries it opens: the app, a server, or an agent's visitor. */
export function libraryHost(): LibraryHost {
  return host;
}

let exitListener = false;

/** Lets go of the Library this process keeps. Quitting never reaches `closeDb`, and a holder file left behind would name a process that is gone. */
export function releaseHeldLibrary(): void {
  if (retakeTimer) clearInterval(retakeTimer);
  retakeTimer = undefined;
  for (const entry of openLibraries.values()) {
    entry.hold?.release();
    entry.hold = null;
  }
}

async function retakeQuietly(): Promise<void> {
  for (const entry of openLibraries.values()) {
    try {
      await retake(entry);
    } catch (error) {
      log.warn("[pond db] taking the Library back failed", error);
    }
  }
}

type WriteScope = (run: () => Promise<void>) => Promise<void>;
/** Runs work when no write of this process is under way. Until something writes, that is any time. */
let writeScope: WriteScope = (run) => run();

/** The executor gives its write queue, which this file can't import: the executor opens the Library through it. */
export function setWriteScope(scope: WriteScope): void {
  writeScope = scope;
}

/** Watches for the day another host takes a Library this process keeps. */
function watchKeptLibraries(): void {
  releaseOnExit();
  retakeTimer ??= setInterval(() => void retakeQuietly(), RETAKE_MS);
  retakeTimer.unref();
}

/**
 * Another host that keeps Libraries can take this one while it is open here: the app
 * opening the Library a server has, or the other way round. When that host closes it, this
 * process still has it open, so it becomes the holder again. Otherwise the holder file
 * would say nobody has the Library, and an agent would edit it under this process.
 * Answers `elsewhere` while the other host still holds it.
 */
export async function retakeLostLibrary(
  libraryId: string | undefined = primary?.paths.libraryId,
): Promise<"held" | "elsewhere" | "retaken"> {
  const mine = libraryId === undefined ? null : openLibraries.get(libraryId);
  return mine ? retake(mine) : "held";
}

async function retake(
  mine: OpenLibraryEntry,
): Promise<"held" | "elsewhere" | "retaken"> {
  const lost = mine.hold;
  if (retaking.has(mine) || !lost?.lost()) return "held";
  const { db } = mine;
  retaking.add(mine);
  try {
    const hold = await holdLibrary(holderFile(mine.paths), host);
    if (!hold.held) return "elsewhere";
    if (
      openLibraries.get(mine.paths.libraryId) !== mine ||
      mine.hold !== lost
    ) {
      /** The Library closed here while this waited. */
      hold.release();
      return "held";
    }
    /** The lost hold names nothing now; this closes what it kept open. */
    lost.release();
    mine.hold = hold;
    log.info("[pond db] took the Library back", mine.paths.libraryId);
    const recover = () =>
      writeScope(async () => {
        if (!db.$raw.open) return;
        await recoverBatchJournal(
          mine.paths.libraryRoot,
          (batchId) =>
            db.$raw
              .prepare("SELECT 1 FROM mutation_commits WHERE batch_id = ?")
              .get(batchId) !== undefined,
        );
        db.$raw.exec("DELETE FROM mutation_commits");
      });
    /**
     * The timer that calls this starts outside any Library. The recovery takes its turn
     * among the writes of the Library it is for: on another Library's queue it could run
     * beside one of this Library's edits and undo it, or be refused while that one switches.
     */
    await (mine === primary
      ? recover()
      : outsideLibrary(() =>
          guestLibrary.run(
            {
              paths: mine.paths,
              db,
              library: {
                id: mine.paths.libraryId,
                name: libraryNameFromPath(mine.paths.libraryRoot),
              },
              lost: beside(mine).lost,
            },
            recover,
          ),
        ));
    return "retaken";
  } finally {
    retaking.delete(mine);
  }
}

function releaseOnExit(): void {
  if (exitListener) return;
  exitListener = true;
  process.once("exit", releaseHeldLibrary);
}

export interface OpenedIndex {
  db: Db;
  vectorEnabled: boolean;
}

/**
 * Opens one Library's index and brings it up to date with the Library folder.
 * It touches no state of the open Library, so a process can open a second Library beside it.
 * `recover` finishes or undoes writes that stopped halfway. Only the process that holds the
 * Library may: for anyone else, a journal on disk can be the holder's write in progress.
 * Pass `"taken"` when this process just took the Library from a holder that is still running.
 */
export async function openLibraryIndex(
  paths: PondPaths,
  options: { recover: boolean | "taken"; compact?: boolean },
): Promise<OpenedIndex> {
  readOrCreateLibraryId(paths.libraryRoot);
  const sqlite = openSqlite(paths.indexDb);
  if (options.compact) {
    try {
      const reclaimed = reclaimFreePages(sqlite);
      if (reclaimed > 0)
        log.info("[pond db] compacted pond index", { reclaimed });
    } catch (error) {
      log.warn("[pond db] compacting pond index failed", error);
    }
  }
  let vectorEnabled: boolean;
  let opened: Db;
  try {
    vectorEnabled = initializePondSchema(sqlite);
    opened = wrapSqlite(sqlite);
    if (options.recover === "taken") {
      await recoverTakenLibrary(paths, sqlite);
    } else if (options.recover) {
      await recoverBatchJournal(
        paths.libraryRoot,
        (batchId) =>
          sqlite
            .prepare("SELECT 1 FROM mutation_commits WHERE batch_id = ?")
            .get(batchId) !== undefined,
      );
      sqlite.exec("DELETE FROM mutation_commits");
    }
    hydrateOrganizationBundle(opened, paths.libraryRoot);
    try {
      hydrateTagsBundle(opened, paths.libraryRoot, paths.backupDir);
    } catch (error) {
      log.warn("[pond db] tags.json hydrate failed", error);
    }
    syncDeletedSources(opened, paths.libraryRoot);
  } catch (error) {
    sqlite.close();
    throw error;
  }
  try {
    syncSeparateRelations(
      sqlite,
      readDismissals(dismissalsFile(paths.libraryRoot)),
    );
  } catch (error) {
    /** Only Duplicates reads these rows, and it refreshes them before each scan. */
    log.warn("[pond db] indexing Keep Separate pairs failed", error);
  }
  return { db: opened, vectorEnabled };
}

/**
 * Undoes the unfinished write of a holder this process just took the Library from.
 * That holder checks its hold with the index's write lock before it commits, so with the
 * lock held here its write has either committed or never will. Undoing it now, not on some
 * later launch, keeps its old journal from being replayed over edits made in between.
 * The holder may be undoing the same write itself, so a failure here is left for the next open.
 */
async function recoverTakenLibrary(
  paths: PondPaths,
  sqlite: Database.Database,
): Promise<void> {
  /** The holder writes its files with this lock held, so a file it is writing now lands before the undo, not after. */
  const undone = await withFileLock(
    writeLockFile(paths),
    () => undoTakenWrite(paths, sqlite),
    { waitMs: takenWriteWaitMs },
  );
  if (undone.locked) return;
  log.warn("[pond db] the taken Library's holder is still writing");
  await undoTakenWrite(paths, sqlite);
}

async function undoTakenWrite(
  paths: PondPaths,
  sqlite: Database.Database,
): Promise<void> {
  try {
    sqlite.exec("BEGIN IMMEDIATE");
  } catch (error) {
    log.warn("[pond db] the taken Library's index is locked", error);
    return;
  }
  try {
    await recoverBatchJournal(
      paths.libraryRoot,
      (batchId) =>
        sqlite
          .prepare("SELECT 1 FROM mutation_commits WHERE batch_id = ?")
          .get(batchId) !== undefined,
    );
    sqlite.exec("DELETE FROM mutation_commits");
  } catch (error) {
    log.warn("[pond db] undoing the taken Library's write failed", error);
  } finally {
    sqlite.exec("COMMIT");
  }
}

async function openPondDb(): Promise<Db> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

  const paths = resolvePaths();
  if (
    openLibraries.has(paths.libraryId) ||
    openingBeside.has(paths.libraryId)
  ) {
    /** Two indexes on one Library would each undo the other's writes. Its own window is brought forward instead. */
    throw new LibraryOpenBesideError();
  }
  log.info("[pond db] opening pond index", paths.indexDb);

  const keeps = host !== "agent";
  const hold = await holdLibrary(
    holderFile(paths),
    host,
    keeps ? { waitMs: holderWaitMs, force: true } : {},
  );
  let opened: OpenedIndex;
  try {
    opened = await openLibraryIndex(paths, {
      recover: hold.held && (hold.forced ? "taken" : true),
      compact: true,
    });
  } catch (error) {
    if (hold.held) hold.release();
    throw error;
  }
  const entry: OpenLibraryEntry = {
    paths,
    db: opened.db,
    hold: hold.held && keeps ? hold : null,
  };
  if (entry.hold) watchKeptLibraries();
  else if (hold.held) hold.release();
  openLibraries.set(paths.libraryId, entry);
  primary = entry;
  markStartup("index-open");

  ensureLibraryMetadata();
  pinOpenLibrary(paths.libraryRoot, paths.libraryId);

  scheduleDataMigrations(opened.db.$raw, opened.vectorEnabled);

  return entry.db;
}

/** The Library the window shows, if it is open now. Never opens one. */
export function shownLibrary(): { paths: PondPaths; db: Db } | null {
  return primary;
}

/**
 * The Library the running code works on, with its paths and its index read together: the
 * visited one inside a visit, else the one the window shows, opened first if need be.
 */
export async function openLibrary(): Promise<{ paths: PondPaths; db: Db }> {
  const guest = guestLibrary.getStore();
  if (guest) return { paths: guest.paths, db: guest.db };
  const db = await shownDb();
  for (const entry of openLibraries.values()) {
    if (entry.db === db) return entry;
  }
  throw new Error("The Library closed while it was opening.");
}

function scheduleDataMigrations(
  sqlite: Database.Database,
  vectorEnabled: boolean,
): void {
  /** Clears what an older Pond left past the ring, in short steps; the insert trigger keeps up from here. */
  const trimChangeLog = (): void => {
    if (!sqlite.open || primary?.db.$raw !== sqlite) return;
    try {
      const more = labelWork("change-log-trim", () => trimSyncActions(sqlite));
      if (more) setImmediate(trimChangeLog);
    } catch (error) {
      log.warn("[pond db] change log trim failed", error);
    }
  };
  setImmediate(trimChangeLog);

  setImmediate(() => {
    if (!sqlite.open || primary?.db.$raw !== sqlite) return;
    try {
      const updated = labelWork("font-backfill", () =>
        backfillFontActivationIndex(sqlite),
      );
      if (updated > 0) {
        log.info("[pond db] font activation backfill", { updated });
      }
    } catch (error) {
      log.warn("[pond db] font activation backfill failed", error);
    }
  });

  const runVecBatch = (): void => {
    if (!sqlite.open || primary?.db.$raw !== sqlite) return;
    try {
      const result = labelWork("vector-backfill", () =>
        backfillVecBatch(sqlite),
      );
      if (result.processed > 0) {
        log.info("[pond db] vec backfill batch", result);
      }
      if (result.hasMore) {
        setImmediate(runVecBatch);
      }
    } catch (error) {
      log.warn("[pond db] vec backfill failed", error);
    }
  };
  const pruneThenBackfill = (): void => {
    if (!sqlite.open || primary?.db.$raw !== sqlite) return;
    try {
      const removed = labelWork("vector-prune", () =>
        pruneStaleVecRows(sqlite),
      );
      if (removed > 0) log.info("[pond db] vec prune", { removed });
    } catch (error) {
      log.warn("[pond db] vec prune failed", error);
    }
    runVecBatch();
  };
  if (vectorEnabled) setImmediate(pruneThenBackfill);
}

/** Hands back each open connection's page cache; reads refill it from the mapped file. */
export function shrinkDbMemory(): void {
  const open = [...openLibraries.values()].map((entry) => entry.db);
  for (const db of [...open, cachedGlobal]) {
    if (db?.$raw.open) db.$raw.pragma("shrink_memory");
  }
}

/** Closes the Library the window shows. A Library open beside it stays open and held. */
export function closeDb(): void {
  const closing = primary;
  if (!closing) return;
  close(closing);
  primary = null;
}

function close(entry: OpenLibraryEntry): void {
  /** Closing writes to the index, so it comes before this process gives the Library up. */
  try {
    entry.db.$raw.close();
  } catch (error) {
    log.warn("[pond db] close failed", error);
  }
  entry.hold?.release();
  entry.hold = null;
  openLibraries.delete(entry.paths.libraryId);
  if (openLibraries.size > 0) return;
  if (retakeTimer) clearInterval(retakeTimer);
  retakeTimer = undefined;
}

/** A Library this process has open beside the one the window shows. */
export interface BesideLibrary {
  paths: PondPaths;
  db: Db;
  /** True once another process has taken the Library, or it has closed here: a write must not commit. */
  lost: () => boolean;
}

function beside(entry: OpenLibraryEntry): BesideLibrary {
  return {
    paths: entry.paths,
    db: entry.db,
    lost: () => entry.hold?.lost() ?? true,
  };
}

/** The Libraries being opened beside the one shown, so two requests for one share a single open. */
const openingBeside = new Map<string, Promise<BesideLibrary | null>>();

/**
 * Opens a Library beside the one the window shows, and keeps it: this process holds it and
 * has its index open until `closeLibraryBeside`. The Library shown stays as it is, and so
 * does everything that works on it. None of the opened Library's background work starts.
 * Two calls for the same Library share one open. Answers null for a Library this process
 * already has open or is opening as the one shown, and, with `take` off, for one another
 * process holds: at launch a Library in use elsewhere is skipped, never taken or waited for.
 */
export function openLibraryBeside(
  paths: PondPaths,
  { take = true }: { take?: boolean } = {},
): Promise<BesideLibrary | null> {
  const opening = openingBeside.get(paths.libraryId);
  if (opening) return opening;
  const opened = openBeside(paths, take).finally(() => {
    openingBeside.delete(paths.libraryId);
  });
  openingBeside.set(paths.libraryId, opened);
  return opened;
}

function isOpenHere(paths: PondPaths): boolean {
  const sameFolder = [...openLibraries.values()].some(
    (entry) => entry.paths.libraryRoot === paths.libraryRoot,
  );
  /** The Library the window shows may still be opening: its paths are set before its index is. */
  const opening =
    pondDbInflight !== null &&
    guestLibrary.exit(() => resolvePaths()).libraryRoot === paths.libraryRoot;
  return sameFolder || opening || openLibraries.has(paths.libraryId);
}

async function openBeside(
  paths: PondPaths,
  take: boolean,
): Promise<BesideLibrary | null> {
  if (isOpenHere(paths)) return null;
  log.info("[pond db] opening a Library beside the one shown", paths.indexDb);
  const hold = await holdLibrary(
    holderFile(paths),
    host,
    take ? { waitMs: holderWaitMs, force: true } : {},
  );
  if (!hold.held) return null;
  let opened: OpenedIndex;
  try {
    opened = await openLibraryIndex(paths, {
      recover: hold.forced ? "taken" : true,
    });
  } catch (error) {
    hold.release();
    throw error;
  }
  if (isOpenHere(paths)) {
    /** The same Library opened in the first window while this one waited for its holder. */
    opened.db.$raw.close();
    hold.release();
    return null;
  }
  const entry: OpenLibraryEntry = { paths, db: opened.db, hold };
  openLibraries.set(paths.libraryId, entry);
  watchKeptLibraries();
  return beside(entry);
}

/** A Library open beside the one the window shows, by id. Never the one shown. */
export function besideLibrary(libraryId: string): BesideLibrary | null {
  const entry = openLibraries.get(libraryId);
  return entry && entry !== primary ? beside(entry) : null;
}

/** The folders of the Libraries open beside the one the first window shows. */
export function besideLibraryRoots(): Array<string> {
  return [...openLibraries.values()].flatMap((entry) =>
    entry === primary ? [] : [entry.paths.libraryRoot],
  );
}

/**
 * Closes a Library open beside the one the window shows. A write in flight there holds the
 * Library's write lock, so the close waits for that lock and never cuts a write off halfway.
 */
export async function closeLibraryBeside(
  libraryId: string,
  { quitting = false }: { quitting?: boolean } = {},
): Promise<void> {
  const entry = openLibraries.get(libraryId);
  if (!entry || entry === primary) return;
  /**
   * A process on its way out takes no lock: it could end between making the lock file and
   * signing it, and the unsigned file would hold up the next launch's first write.
   */
  if (quitting) {
    close(entry);
    return;
  }
  const closed = await withFileLock(writeLockFile(entry.paths), async () =>
    close(entry),
  );
  /** A lock nobody lets go of must not keep the Library open for good. */
  if (!closed.locked && openLibraries.get(libraryId) === entry) close(entry);
}

function ensureLibraryMetadata(): void {
  const paths = resolvePaths();
  if (!existsSync(paths.libraryRoot)) return;
  if (existsSync(paths.libraryMetadata)) return;
  readOrCreateLibraryId(paths.libraryRoot);
}
