import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, uptime } from "node:os";
import { basename, dirname, join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../../shared/constants";
import { sandboxAppPaths } from "../app-paths";
import { prepareBatchJournal } from "../core/batch-journal";
import {
  executeBatch,
  registerSyncActionListener,
  resumeMutations,
  suspendMutations,
} from "../core/executor";
import { withFileLock } from "../core/file-lock";
import { listFolders } from "../core/folders";
import {
  holderFile,
  holdLibrary,
  readHolder,
  writeLockFile,
} from "../core/library-holder";
import {
  resumeLibraryTransfers,
  runLibraryTransfer,
  stopLibraryTransfers,
} from "../core/library-transfers";
import {
  createLockPassword,
  currentLibraryKey,
  lockAllNotes,
  lockFirstWindowNotes,
  onNoteLockChange,
  unlockWithPassword,
} from "../core/note-lock/session";
import {
  inLibraryBeside,
  inOpenLibrary,
  inSecondWindowLibrary,
  inShownLibrary,
} from "../core/open-library";
import { flushPortableMetadata } from "../core/portable-metadata";
import {
  getPrefs,
  getVideoDownloadPrefs,
  invalidatePrefs,
  setPrefs,
  setVideoDownloadPrefs,
  subscribePrefs,
} from "../core/prefs";
import { rememberSaveDrag, resolveSaveDrop } from "../core/save-drag-session";
import { splitAllStatus, startSplitAll } from "../core/split-all";
import {
  cancelOwnTransferJob,
  dismissOwnTransferJob,
  ownTransferJobs,
  runTransferJob,
} from "../core/transfer-jobs";
import { mergeIntoShownLibrary } from "../core/transfer-operations";
import {
  canUndo,
  clearUndoHistory,
  forgetUndoHistory,
  recordForUndo,
} from "../core/undo";
import {
  focusedLibrary,
  inFocusedLibrary,
  inLibraryOf,
} from "../core/window-library";
import { inWindowLibrary, resolvePondSavePath } from "../ipc/helpers";
import { answerQuery } from "../ipc/queries";
import { serializeLocationChange } from "../ipc/queries/location-change-queue";
import {
  refuseChannelInSecondWindow,
  refuseQueryInSecondWindow,
} from "../ipc/second-window-access";
import { broadcast, broadcastEverywhere } from "../lib/broadcast";
import { writeBundleJson } from "../lib/library-config";
import { pondMediaHost } from "../lib/pond-url";
import {
  besideLibraryOfWindow,
  followWindowLibrary,
  forgetWindowLibrary,
  mediaKeyOfLibrary,
  noteLibraryWindowFocused,
  showLibraryInWindow,
} from "../lib/window-libraries";
import { startLibraryBackgroundWork } from "../library-services";
import { invalidatePaths, libraryPaths, resolvePaths } from "../paths";
import { servePondUrl } from "../protocol";
import { loadTrayContents } from "../tray-menu";
import { guestLibrary, outsideLibrary, visitedLibrary } from "./guest";
import {
  besideLibrary,
  closeDb,
  closeLibraryBeside,
  getDb,
  openLibrary,
  openLibraryBeside,
  openLibraryIndex,
  releaseHeldLibrary,
  retakeLostLibrary,
  setLibraryHost,
  shownLibrary,
  UnplacedLibraryReadError,
  unplacedLibraryReads,
} from "./lifecycle";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function create(id: string): Transaction {
  return {
    kind: "create",
    model: "save",
    id,
    data: {
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      status: "complete",
    },
  };
}

function rate(rating: number, before: number | null): Transaction {
  return {
    kind: "update",
    model: "save",
    id: "visited",
    before: { rating: before },
    patch: { rating },
  };
}

/** How often a read from the function named `name` was reported as having no Library. */
function reported(name: string): number {
  return unplacedLibraryReads()
    .filter((read) => read.site.includes(name))
    .reduce((total, read) => total + read.count, 0);
}

async function missedByTheApp() {
  return getDb();
}

async function sharedByTwoCallers() {
  return getDb();
}

async function firstThroughShared() {
  return sharedByTwoCallers();
}

async function secondThroughShared() {
  return sharedByTwoCallers();
}

async function askedBeforeItOpened() {
  return getDb();
}

async function leftItsCall() {
  return getDb();
}

async function placedInTheApp() {
  return getDb();
}

async function onlyOneLibrary() {
  return getDb();
}

/** Whether locked Notes are open in the first window's Library and in the second window's. */
function notesOpen(): Promise<[boolean, boolean]> {
  return Promise.all([
    inShownLibrary(async () => currentLibraryKey() !== null),
    inLibraryBeside("second-library", async () => currentLibraryKey() !== null),
  ]);
}

async function autoDownload(): Promise<boolean> {
  return (await getVideoDownloadPrefs()).autoDownload;
}

async function dropped(): Promise<Array<string>> {
  return resolveSaveDrop(["/second/dragged.png"]);
}

function savedIn(
  db: Awaited<ReturnType<typeof getDb>> | undefined,
): Array<string> {
  if (!db) return [];
  return db
    .select({ id: saves.id })
    .from(saves)
    .all()
    .map((row) => row.id);
}

/** The Library what belongs to the whole app would act on now. */
function acting(): Promise<string> {
  return inFocusedLibrary(async () => resolvePaths().libraryId);
}

/** The Library the menu bar menu names now. */
async function inMenuBar(): Promise<string> {
  return (await loadTrayContents(0))[0].libraryName;
}

/** Writes the same Save's Note file into a Library's folder. */
function putNote(savesDir: string, text: string): void {
  const folder = join(savesDir, "01SAMEID.info");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "note.txt"), text);
}

/** What a page gets for that Note file from the `pond://` host it asks. */
async function readNote(host: string): Promise<string | number> {
  const response = await servePondUrl(new Request(`pond://${host}/note.txt`));
  return response.ok ? response.text() : response.status;
}

/** A request to export from the Library the caller works in. */
function exportTo(destination: string) {
  return {
    kind: "export_files" as const,
    origin: resolvePaths().libraryRoot,
    destination,
  };
}

/** The jobs written under `folder`, by name. Earlier runs leave theirs in the shared store. */
function names(
  jobs: Awaited<ReturnType<typeof ownTransferJobs>>,
  folder: string,
) {
  return jobs.flatMap((job) =>
    dirname(job.request.destination) === folder
      ? [basename(job.request.destination)]
      : [],
  );
}

function noMinimum(): null {
  return null;
}

describe.skipIf(!nativeAvailable())("opening a Library", () => {
  let root = "";
  let appData = "";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pond-lifecycle-"));
    vi.stubEnv("POND_SANDBOX", root);
    appData = sandboxAppPaths(root).userData;
    invalidatePaths();
    resolvePaths(join(root, "Open.pond"), appData);
  });
  afterEach(async () => {
    await closeLibraryBeside("second-library");
    closeDb();
    setLibraryHost("agent");
    invalidatePaths();
    vi.unstubAllEnvs();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  /** A second Library's folder and paths, the way the switcher resolves one that isn't open. */
  function secondLibrary() {
    const second = join(root, "Second.pond");
    mkdirSync(join(second, "items"), { recursive: true });
    writeFileSync(
      join(second, "metadata.json"),
      JSON.stringify({ id: "second-library", name: "Second" }),
    );
    return libraryPaths(appData, second, "second-library");
  }

  it("opens a second Library beside the open one and keeps their Saves apart", async () => {
    const open = await getDb();
    await executeBatch([create("in-open")]);

    const paths = secondLibrary();
    const { db } = await openLibraryIndex(paths, { recover: true });
    try {
      await guestLibrary.run(
        { paths, db, library: { id: paths.libraryId, name: "Second" } },
        () => executeBatch([create("in-second")]),
      );
      const ids = (from: typeof open) =>
        from
          .select({ id: saves.id })
          .from(saves)
          .all()
          .map((row) => row.id);
      expect(ids(db)).toEqual(["in-second"]);
      expect(ids(open)).toEqual(["in-open"]);
      expect(existsSync(join(paths.savesDir, "in-second.info"))).toBe(true);
      expect(existsSync(join(resolvePaths().savesDir, "in-second.info"))).toBe(
        false,
      );
      /** Opening the second Library left the open one in place. */
      expect(await getDb()).toBe(open);
    } finally {
      db.$raw.close();
    }
  });

  it("keeps a Library open beside the one shown, with each edit in its own", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    const heard: Array<string> = [];
    const stop = registerSyncActionListener((action) => {
      heard.push(action.modelId);
    });
    const told: Array<string> = [];
    try {
      const second = await openLibraryBeside(secondLibrary());
      if (!second) throw new Error("The second Library did not open.");

      await inShownLibrary(() => executeBatch([create("in-shown")]));
      await inLibraryBeside(
        "second-library",
        () => executeBatch([create("in-second")]),
        (action) => {
          told.push(action.modelId);
        },
      );

      expect(savedIn(shown.db)).toEqual(["in-shown"]);
      expect(savedIn(second.db)).toEqual(["in-second"]);
      expect(existsSync(join(second.paths.savesDir, "in-second.info"))).toBe(
        true,
      );
      expect(existsSync(join(shown.paths.savesDir, "in-second.info"))).toBe(
        false,
      );
      /** The Library shown runs its Rules and workers from these; they hear only their own. */
      expect(heard).toEqual(["in-shown"]);
      expect(told).toEqual(["in-second"]);
      for (const paths of [shown.paths, second.paths]) {
        expect(readHolder(holderFile(paths))).toMatchObject({
          pid: process.pid,
          host: "app",
        });
      }
      expect(await openLibrary()).toBe(shown);
      expect(shownLibrary()).toBe(shown);
    } finally {
      stop();
    }
  });

  it("leaves a Library open beside as it is when the one shown closes", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    if (!second) throw new Error("The second Library did not open.");

    closeDb();

    expect(readHolder(holderFile(shown.paths))).toBeNull();
    expect(readHolder(holderFile(second.paths))).toMatchObject({
      pid: process.pid,
      host: "app",
    });
    expect(second.lost()).toBe(false);
    await inLibraryBeside("second-library", () =>
      executeBatch([create("after-the-switch")]),
    );
    expect(savedIn(second.db)).toEqual(["after-the-switch"]);
  });

  it("closes a Library open beside and leaves the one shown", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    if (!second) throw new Error("The second Library did not open.");
    const closed = Promise.withResolvers<void>();
    const late = inLibraryBeside("second-library", async () => {
      await closed.promise;
      return executeBatch([create("too-late")]);
    });

    await closeLibraryBeside("second-library");
    closed.resolve();

    await expect(late).rejects.toThrow();
    expect(second.db.$raw.open).toBe(false);
    expect(second.lost()).toBe(true);
    expect(readHolder(holderFile(second.paths))).toBeNull();
    expect(besideLibrary("second-library")).toBeNull();
    await expect(
      inLibraryBeside("second-library", () => getDb()),
    ).rejects.toThrow("isn't open");
    expect(readHolder(holderFile(shown.paths))).toMatchObject({ host: "app" });
    await inShownLibrary(() => executeBatch([create("still-shown")]));
    expect(savedIn(shown.db)).toEqual(["still-shown"]);
    expect(existsSync(join(shown.paths.savesDir, "too-late.info"))).toBe(false);
  });

  it("opens no Library twice, and never treats the one shown as open beside", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    expect(await openLibraryBeside(shown.paths)).toBeNull();
    expect(besideLibrary(shown.paths.libraryId)).toBeNull();

    const paths = secondLibrary();
    const second = await openLibraryBeside(paths);
    expect(await openLibraryBeside(paths)).toBeNull();
    expect(besideLibrary("second-library")?.db).toBe(second?.db);

    await closeLibraryBeside(shown.paths.libraryId);
    expect((await openLibrary()).db.$raw.open).toBe(true);
  });

  it("takes back a Library open beside when the host that took it closes it", async () => {
    setLibraryHost("app");
    await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    if (!second) throw new Error("The second Library did not open.");
    const file = holderFile(second.paths);

    const server = await holdLibrary(file, "server", { force: true });
    if (!server.held) throw new Error("The server could not take the Library.");
    expect(second.lost()).toBe(true);
    expect(await retakeLostLibrary("second-library")).toBe("elsewhere");
    await expect(
      inLibraryBeside("second-library", () =>
        executeBatch([create("while-taken")]),
      ),
    ).rejects.toThrow();
    server.release();

    expect(await retakeLostLibrary("second-library")).toBe("retaken");
    expect(second.lost()).toBe(false);
    expect(await retakeLostLibrary()).toBe("held");
    await inLibraryBeside("second-library", () =>
      executeBatch([create("taken-back")]),
    );
    expect(savedIn(second.db)).toEqual(["taken-back"]);
  });

  it("lets go of every Library it keeps when the app quits", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    if (!second) throw new Error("The second Library did not open.");
    releaseHeldLibrary();
    expect(existsSync(holderFile(shown.paths))).toBe(false);
    expect(existsSync(holderFile(second.paths))).toBe(false);
  });

  it("answers the open Library's paths and index together, and a visited Library's inside a visit", async () => {
    const open = await openLibrary();
    expect(open.db).toBe(await getDb());
    expect(open.paths.libraryRoot).toBe(join(root, "Open.pond"));
    expect(await openLibrary()).toBe(open);

    const paths = secondLibrary();
    const { db } = await openLibraryIndex(paths, { recover: true });
    try {
      const visited = await guestLibrary.run(
        { paths, db, library: { id: paths.libraryId, name: "Second" } },
        () => openLibrary(),
      );
      expect(visited).toEqual({ paths, db });
      expect(await openLibrary()).toBe(open);
    } finally {
      db.$raw.close();
    }
  });

  it("answers for the Library open now once another has opened in its place", async () => {
    const first = await openLibrary();

    closeDb();
    invalidatePaths();
    resolvePaths(join(root, "Next.pond"), appData);
    const next = await openLibrary();

    expect(first.db.$raw.open).toBe(false);
    expect(next.db.$raw.open).toBe(true);
    expect(next.paths.libraryRoot).toBe(join(root, "Next.pond"));
    expect(next.paths.libraryId).not.toBe(first.paths.libraryId);
    expect(next.db).toBe(await getDb());
  });

  it("keeps a run that started in the open Library out of the one that opens next", async () => {
    const first = await getDb();
    const firstRoot = resolvePaths().libraryRoot;

    await inOpenLibrary(async () => {
      closeDb();
      invalidatePaths();
      resolvePaths(join(root, "Next.pond"), appData);

      expect(await getDb()).toBe(first);
      expect(resolvePaths().libraryRoot).toBe(firstRoot);
      await expect(executeBatch([create("late")])).rejects.toThrow();
    });

    const next = await getDb();
    expect(next).not.toBe(first);
    expect(next.select({ id: saves.id }).from(saves).all()).toEqual([]);
    expect(existsSync(join(resolvePaths().savesDir, "late.info"))).toBe(false);
  });

  it("runs a window's call as it always has while no Library is open, and opens none", async () => {
    expect(shownLibrary()).toBeNull();
    const inside = await inShownLibrary(async () => guestLibrary.getStore());
    expect(inside).toBeUndefined();
    expect(shownLibrary()).toBeNull();
  });

  it("keeps a window's call in the Library shown when it started", async () => {
    const first = await getDb();

    await inShownLibrary(async () => {
      closeDb();
      invalidatePaths();
      resolvePaths(join(root, "Next.pond"), appData);
      expect(await getDb()).toBe(first);
    });

    expect(await getDb()).not.toBe(first);
  });

  it("runs a Library channel's call in the Library shown, with the call's own arguments", async () => {
    await getDb();
    const where = inWindowLibrary((_event, id: string) => ({
      id,
      root: guestLibrary.getStore()?.paths.libraryRoot,
    }));

    expect(await where({ sender: { id: 1 } }, "a-save")).toEqual({
      id: "a-save",
      root: join(root, "Open.pond"),
    });
  });

  it("runs each window's call in the Library that window shows", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    if (!second) throw new Error("The second Library did not open.");
    showLibraryInWindow(7, "second-library");
    /** A preview opened from the second window, and one opened from the first. */
    followWindowLibrary(8, 7);
    followWindowLibrary(9, 1);
    try {
      const add = inWindowLibrary((_event, id: string) =>
        executeBatch([create(id)]),
      );
      await add({ sender: { id: 1 } }, "from-first");
      await add({ sender: { id: 7 } }, "from-second");
      await add({ sender: { id: 8 } }, "from-its-preview");
      await add({ sender: { id: 9 } }, "from-first-preview");

      expect(savedIn(shown.db)).toEqual(["from-first", "from-first-preview"]);
      expect(savedIn(second.db)).toEqual(["from-its-preview", "from-second"]);
      expect(besideLibraryOfWindow(7)).toBe("second-library");
      expect(besideLibraryOfWindow(1)).toBeUndefined();
    } finally {
      for (const id of [7, 8, 9]) forgetWindowLibrary(id);
    }
  });

  it("fails a window's call once its Library has closed, and never answers from the first window's", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    await openLibraryBeside(secondLibrary());
    showLibraryInWindow(7, "second-library");
    try {
      const add = inWindowLibrary((_event, id: string) =>
        executeBatch([create(id)]),
      );
      await closeLibraryBeside("second-library");

      await expect(add({ sender: { id: 7 } }, "astray")).rejects.toThrow(
        "isn't open",
      );
      expect(savedIn(shown.db)).toEqual([]);

      /** A page's id is never used again, so a late call from the closed window fails for good. */
      forgetWindowLibrary(7);
      await expect(add({ sender: { id: 7 } }, "late")).rejects.toThrow(
        "That window has closed.",
      );
      expect(savedIn(shown.db)).toEqual([]);
    } finally {
      forgetWindowLibrary(7);
    }
  });

  it("keeps a call in the Library its window showed when it was made, whatever the window does next", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    showLibraryInWindow(7, "second-library");
    const loaded = Promise.withResolvers<void>();

    /** The registry is still loading when the window closes. */
    const asked = answerQuery(
      { sender: { id: 7 } },
      "saves.create",
      undefined,
      async () => {
        await loaded.promise;
        return async () => executeBatch([create("asked-before-it-closed")]);
      },
    );
    forgetWindowLibrary(7);
    loaded.resolve();

    await expect(asked).resolves.toHaveLength(1);
    expect(savedIn(second?.db)).toEqual(["asked-before-it-closed"]);
    expect(savedIn(shown.db)).toEqual([]);
  });

  it("takes a second window's Library back in that Library, while the first window is switching", async () => {
    setLibraryHost("app");
    await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    if (!second) throw new Error("The second Library did not open.");
    const server = await holdLibrary(holderFile(second.paths), "server", {
      force: true,
    });
    if (!server.held) throw new Error("The server could not take the Library.");
    server.release();

    /** The first window's writes are held, as they are halfway through a switch. */
    await suspendMutations();
    try {
      expect(await retakeLostLibrary("second-library")).toBe("retaken");
    } finally {
      resumeMutations();
    }
    await inLibraryBeside("second-library", () =>
      executeBatch([create("after-taking-back")]),
    );
    expect(savedIn(second.db)).toEqual(["after-taking-back"]);
  });

  it("keeps each Library's locked Notes open on its own, and closes them all when the computer locks", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    const password = "correct horse battery";
    const heard: Array<string> = [];
    let waiting: { count: number; done: () => void } | null = null;
    const until = (count: number): Promise<void> => {
      if (heard.length >= count) return Promise.resolve();
      const reached = Promise.withResolvers<void>();
      waiting = { count, done: reached.resolve };
      return reached.promise;
    };
    const stop = onNoteLockChange((status) => {
      heard.push(
        `${visitedLibrary()?.library.id ?? "first"}:${status.unlocked}`,
      );
      if (waiting && heard.length >= waiting.count) waiting.done();
    });
    try {
      await inShownLibrary(() => createLockPassword(password));
      await inLibraryBeside("second-library", () =>
        createLockPassword(password),
      );
      await until(2);
      /** A check in either window leaves the other's Notes open. */
      expect(await notesOpen()).toEqual([true, true]);

      /** The first window changing Library closes its own only. */
      lockFirstWindowNotes();
      await until(3);
      expect(await notesOpen()).toEqual([false, true]);

      await inShownLibrary(() => unlockWithPassword(password));
      await until(4);
      lockAllNotes();
      await until(6);
      expect(await notesOpen()).toEqual([false, false]);
      /** Each Library's windows hear of their own. */
      expect(heard.slice(4).toSorted()).toEqual([
        "first:false",
        "second-library:false",
      ]);
    } finally {
      stop();
      lockAllNotes();
    }
  });

  it("keeps each Library's download settings its own, and this computer's copy the first window's", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());

    await inLibraryBeside("second-library", () =>
      setVideoDownloadPrefs({ autoDownload: true }),
    );
    /** The copy the first window's Library is seeded from is untouched. */
    invalidatePrefs();
    expect(await inShownLibrary(autoDownload)).toBe(false);
    await inShownLibrary(() => setVideoDownloadPrefs({ autoDownload: false }));

    /** The second window reads its Library's own, not this computer's copy. */
    expect(await inLibraryBeside("second-library", autoDownload)).toBe(true);
  });

  it("leaves a second window's Undo, transfers and drags alone when the first window changes Library", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    try {
      await inLibraryBeside("second-library", async () => {
        recordForUndo(create("in-second"));
      });
      await inShownLibrary(async () => {
        recordForUndo(create("in-first"));
      });
      await stopLibraryTransfers();
      clearUndoHistory();

      expect(await inShownLibrary(async () => canUndo())).toBe(false);
      expect(
        await inLibraryBeside("second-library", async () => canUndo()),
      ).toBe(true);
      await expect(
        inLibraryBeside("second-library", () =>
          runLibraryTransfer(async () => "imported"),
        ),
      ).resolves.toBe("imported");
      await expect(
        inShownLibrary(() => runLibraryTransfer(async () => "imported")),
      ).rejects.toThrow("The library is changing.");

      /** Saves dragged out of one Library are files to import in the other. */
      await inLibraryBeside("second-library", async () =>
        rememberSaveDrag([{ id: "dragged", path: "/second/dragged.png" }]),
      );
      expect(await inShownLibrary(dropped)).toEqual([]);
      expect(await inLibraryBeside("second-library", dropped)).toEqual([
        "dragged",
      ]);
    } finally {
      resumeLibraryTransfers();
      forgetUndoHistory("second-library");
      clearUndoHistory();
    }
  });

  it("shows each window its own Library's transfer jobs, and lets it stop and clear only those", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    await inShownLibrary(() =>
      runTransferJob(exportTo(join(root, "from-first")), async () => {}),
    );
    const started = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    const running = inLibraryBeside("second-library", () =>
      runTransferJob(exportTo(join(root, "from-second")), async () => {
        started.resolve();
        await go.promise;
      }),
    );
    await started.promise;
    const first = await inShownLibrary(ownTransferJobs);
    const second = await inLibraryBeside("second-library", ownTransferJobs);
    expect(names(first, root)).toEqual(["from-first"]);
    expect(names(second, root)).toEqual(["from-second"]);
    const mine = first.find((job) => dirname(job.request.destination) === root);
    const [theirs] = second;
    if (!mine || !theirs) throw new Error("Missing transfer job");

    /** The first window can neither stop nor clear the second window's job. */
    expect(await inShownLibrary(() => cancelOwnTransferJob(theirs.id))).toEqual(
      { ok: false, error: "This transfer already finished." },
    );
    expect(
      await inLibraryBeside("second-library", () =>
        dismissOwnTransferJob(mine.id),
      ),
    ).toEqual({ ok: false, error: "This transfer is already gone." });
    expect(names(await inShownLibrary(ownTransferJobs), root)).toEqual([
      "from-first",
    ]);

    expect(
      await inLibraryBeside("second-library", () =>
        cancelOwnTransferJob(theirs.id),
      ),
    ).toEqual({ ok: true });
    go.resolve();
    await expect(running).rejects.toThrow();
    expect(await inShownLibrary(() => dismissOwnTransferJob(mine.id))).toEqual({
      ok: true,
    });
    expect(
      await inLibraryBeside("second-library", () =>
        dismissOwnTransferJob(theirs.id),
      ),
    ).toEqual({ ok: true });
  });

  it("shows a second window none of the first window's background state", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    expect(await inShownLibrary(async () => inSecondWindowLibrary())).toBe(
      false,
    );
    expect(
      await inLibraryBeside("second-library", async () =>
        inSecondWindowLibrary(),
      ),
    ).toBe(true);

    /** A long job of the first window's Library reads as running there only. */
    const hold = Promise.withResolvers<void>();
    const paged = Promise.withResolvers<void>();
    await inShownLibrary(async () =>
      startSplitAll({
        page: async () => {
          paged.resolve();
          return [];
        },
        minMedia: async () => {
          await hold.promise;
          return noMinimum;
        },
        split: () => Promise.reject(new Error("Nothing to split")),
        library: () => "open-library",
        pause: async () => {},
      }),
    );
    try {
      expect((await inShownLibrary(async () => splitAllStatus())).running).toBe(
        true,
      );
      expect(
        (await inLibraryBeside("second-library", async () => splitAllStatus()))
          .running,
      ).toBe(false);
    } finally {
      hold.resolve();
      await paged.promise;
    }
  });

  it("refuses in a second window what drives the first window's background work", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    showLibraryInWindow(7, "second-library");
    try {
      const refused = "This works in Pond's first window.";
      expect(() => refuseQueryInSecondWindow(7, "librarySync.create")).toThrow(
        refused,
      );
      expect(() => refuseQueryInSecondWindow(7, "autoImport.set")).toThrow(
        refused,
      );
      expect(() => refuseChannelInSecondWindow(7, IPC.syncRunAll)).toThrow(
        refused,
      );
      /** Reading and editing its own Library stays open to it, and the first window loses nothing. */
      refuseQueryInSecondWindow(7, "settings.getPrefs");
      refuseQueryInSecondWindow(1, "librarySync.create");
      refuseChannelInSecondWindow(1, IPC.syncRunAll);
      refuseChannelInSecondWindow(7, IPC.tx);
    } finally {
      forgetWindowLibrary(7);
    }
  });

  it("tells each window of its own Library's changes, and every window of the app's", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    showLibraryInWindow(7, "second-library");
    const sent: Array<string> = [];
    const windows = [1, 7].map((id) => ({
      isDestroyed: () => false,
      webContents: {
        id,
        getURL: () => "pond://app/index.html",
        send: (channel: string) => void sent.push(`${channel} to ${id}`),
      },
    }));
    try {
      await inShownLibrary(async () => broadcast("first", null, windows));
      broadcast("no-library", null, windows);
      await inLibraryBeside("second-library", async () =>
        broadcast("second", null, windows),
      );
      broadcastEverywhere("app", null, windows);

      expect(sent).toEqual([
        "first to 1",
        "no-library to 1",
        "second to 7",
        "app to 1",
        "app to 7",
      ]);
    } finally {
      forgetWindowLibrary(7);
    }
  });

  it("keeps each Library's settings its own, and shares the app's between them", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    await inShownLibrary(() => setPrefs({ folderViews: { a: { zoom: 130 } } }));
    const heard: Array<Awaited<ReturnType<typeof getPrefs>>> = [];
    const told = Promise.withResolvers<void>();
    const stop = subscribePrefs((prefs) => {
      heard.push(prefs);
      told.resolve();
    });
    try {
      await inLibraryBeside("second-library", () =>
        setPrefs({ folderViews: { a: { zoom: 200 } } }),
      );
      /** The first window's Library, its cache and its listeners saw nothing of it. */
      expect(heard).toEqual([]);
      expect((await inShownLibrary(getPrefs)).folderViews.a?.zoom).toBe(130);

      const muted = !(await inShownLibrary(getPrefs)).viewer.videoMuted;
      await inLibraryBeside("second-library", () =>
        setPrefs({ viewer: { videoMuted: muted } }),
      );
      await told.promise;
      expect(heard).toHaveLength(1);
      expect(heard[0]?.viewer.videoMuted).toBe(muted);
      expect(heard[0]?.folderViews.a?.zoom).toBe(130);
      const second = await inLibraryBeside("second-library", getPrefs);
      expect(second.viewer.videoMuted).toBe(muted);
      expect(second.folderViews.a?.zoom).toBe(200);
    } finally {
      stop();
    }
  });

  it("serves a window's files from the Library that window shows", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    const second = await openLibraryBeside(secondLibrary());
    if (!second) throw new Error("The second Library did not open.");
    showLibraryInWindow(7, "second-library");
    const key = mediaKeyOfLibrary("second-library");
    putNote(shown.paths.savesDir, "from the first");
    putNote(second.paths.savesDir, "from the second");
    try {
      expect(await readNote("01sameid")).toBe("from the first");
      expect(await readNote(`01sameid.${key}`)).toBe("from the second");
      expect(
        await inLibraryBeside("second-library", async () =>
          pondMediaHost("01SAMEID"),
        ),
      ).toBe(`01SAMEID.${key}`);
      expect(await inShownLibrary(async () => pondMediaHost("01SAMEID"))).toBe(
        "01SAMEID",
      );
      expect(
        await inLibraryBeside("second-library", async () =>
          resolvePondSavePath(`pond://01sameid.${key}/note.txt`),
        ),
      ).toEqual({
        saveId: "01SAMEID",
        path: join(second.paths.savesDir, "01SAMEID.info", "note.txt"),
      });

      await closeLibraryBeside("second-library");
      expect(await readNote(`01sameid.${key}`)).toBe(404);
      expect(await readNote("01sameid.unknown")).toBe(404);
    } finally {
      forgetWindowLibrary(7);
    }
  });

  it("shares one open between two requests for the same Library", async () => {
    setLibraryHost("app");
    await openLibrary();
    const paths = secondLibrary();

    const [first, again] = await Promise.all([
      openLibraryBeside(paths),
      openLibraryBeside(paths),
    ]);

    /** Opened twice, the second would take the hold from the first and leave it refusing writes. */
    expect(first?.db).toBeDefined();
    expect(again?.db).toBe(first?.db);
    expect(first?.lost()).toBe(false);
    await inLibraryBeside("second-library", () =>
      executeBatch([create("after-both")]),
    );
    expect(savedIn(besideLibrary("second-library")?.db)).toEqual([
      "after-both",
    ]);
  });

  it("waits for a write in flight before a Library open beside closes", async () => {
    setLibraryHost("app");
    await openLibrary();
    const paths = secondLibrary();
    await openLibraryBeside(paths);
    const order: Array<string> = [];
    const closing = Promise.withResolvers<void>();

    /** A write to the Library's files holds this lock for as long as it takes. */
    await withFileLock(writeLockFile(paths), async () => {
      void closeLibraryBeside("second-library").then(() => {
        order.push("closed");
        closing.resolve();
      });
      await openLibrary();
      order.push("written");
    });
    await closing.promise;

    expect(order).toEqual(["written", "closed"]);
    expect(besideLibrary("second-library")).toBeNull();
  });

  it("keeps a second window's edits going while the first window switches Library", async () => {
    setLibraryHost("app");
    await openLibrary();
    await openLibraryBeside(secondLibrary());
    await suspendMutations();
    try {
      await expect(
        inShownLibrary(() => executeBatch([create("in-first")])),
      ).rejects.toThrow("changing");
      await inLibraryBeside("second-library", () =>
        executeBatch([create("meanwhile")]),
      );
      expect(savedIn(besideLibrary("second-library")?.db)).toEqual([
        "meanwhile",
      ]);
    } finally {
      resumeMutations();
    }
  });

  it("acts for the whole app on the Library whose window was focused last, and falls back to the first", async () => {
    setLibraryHost("app");
    const shown = await openLibrary();
    await openLibraryBeside(secondLibrary());
    showLibraryInWindow(7, "second-library");
    try {
      expect(await acting()).toBe(shown.paths.libraryId);

      noteLibraryWindowFocused(7);
      expect(await acting()).toBe("second-library");
      expect(await inMenuBar()).toBe("Second");
      /** An overlay stays in the Library it opened for, whichever window takes focus next. */
      const openedFor = focusedLibrary();
      noteLibraryWindowFocused(1);
      expect(await acting()).toBe(shown.paths.libraryId);
      expect(await inMenuBar()).toBe("My Pond");
      expect(
        await inLibraryOf(openedFor, async () => resolvePaths().libraryId),
      ).toBe("second-library");

      noteLibraryWindowFocused(7);
      await closeLibraryBeside("second-library");
      expect(await acting()).toBe(shown.paths.libraryId);
      await expect(
        inLibraryOf(openedFor, async () => resolvePaths().libraryId),
      ).rejects.toThrow("isn't open");

      forgetWindowLibrary(7);
      expect(await acting()).toBe(shown.paths.libraryId);
    } finally {
      forgetWindowLibrary(7);
      noteLibraryWindowFocused(1);
    }
  });

  it("starts a Library's background work inside that Library, where it stays after a switch", async () => {
    const first = await getDb();
    const later = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<Awaited<ReturnType<typeof getDb>>>();

    await startLibraryBackgroundWork(async () => {
      void later.promise.then(async () => reached.resolve(await getDb()));
    });
    closeDb();
    invalidatePaths();
    resolvePaths(join(root, "Next.pond"), appData);
    const next = await getDb();
    later.resolve();

    expect(await reached.promise).toBe(first);
    expect(first.$raw.open).toBe(false);
    expect(next.$raw.open).toBe(true);
  });

  it("changes Library outside the Library that asked, so what follows works on the new one", async () => {
    const first = await getDb();

    const next = await inShownLibrary(() =>
      serializeLocationChange(async () => {
        closeDb();
        invalidatePaths();
        resolvePaths(join(root, "Next.pond"), appData);
        return getDb();
      }),
    );

    expect(next).not.toBe(first);
    expect(next.$raw.open).toBe(true);
    expect(await getDb()).toBe(next);
  });

  it("starts work that outlives a Library with no Library of its own", async () => {
    await getDb();
    const fired = Promise.withResolvers<[unknown, unknown]>();

    await inShownLibrary(async () => {
      const kept = Promise.withResolvers<unknown>();
      setImmediate(() => kept.resolve(guestLibrary.getStore()));
      outsideLibrary(() =>
        setImmediate(() => {
          void kept.promise.then((inside) =>
            fired.resolve([inside, guestLibrary.getStore()]),
          );
        }),
      );
    });

    const [inside, outside] = await fired.promise;
    expect(inside).toMatchObject({ open: true });
    expect(outside).toBeUndefined();
  });

  it("tells the open Library's listeners of an edit made in its context, and not of one in a visit", async () => {
    await getDb();
    const heard: Array<string> = [];
    const stop = registerSyncActionListener((action) => {
      heard.push(action.modelId);
    });
    const paths = secondLibrary();
    const { db } = await openLibraryIndex(paths, { recover: true });
    try {
      await inOpenLibrary(() => executeBatch([create("in-open")]));
      await guestLibrary.run(
        { paths, db, library: { id: paths.libraryId, name: "Second" } },
        () => executeBatch([create("in-second")]),
      );
      expect(heard).toEqual(["in-open"]);
    } finally {
      stop();
      db.$raw.close();
    }
  });

  it("keeps the same entry for a Library across losing it and taking it back", async () => {
    setLibraryHost("server");
    const before = await openLibrary();
    const file = holderFile(before.paths);

    const app = await holdLibrary(file, "app", { force: true });
    if (!app.held) throw new Error("The app could not take the Library.");
    app.release();
    expect(await retakeLostLibrary()).toBe("retaken");

    expect(await openLibrary()).toBe(before);
    expect(readHolder(file)).toMatchObject({
      pid: process.pid,
      host: "server",
    });
  });

  it("holds the Library while the app has it open and lets go on close", async () => {
    setLibraryHost("app");
    await openLibrary();
    const file = holderFile(resolvePaths());
    expect(readHolder(file)).toMatchObject({ pid: process.pid, host: "app" });
    closeDb();
    expect(readHolder(file)).toBeNull();
  });

  it("closes the index before it lets go of the Library", async () => {
    setLibraryHost("app");
    const { $raw: sqlite } = (await openLibrary()).db;
    const file = holderFile(resolvePaths());
    const close = sqlite.close.bind(sqlite);
    let heldAtClose: boolean | undefined;
    sqlite.close = () => {
      heldAtClose = readHolder(file) !== null;
      return close();
    };

    closeDb();

    expect(heldAtClose).toBe(true);
    expect(sqlite.open).toBe(false);
    expect(readHolder(file)).toBeNull();
  });

  it("lets go when the app quits without closing the Library", async () => {
    setLibraryHost("app");
    await openLibrary();
    const file = holderFile(resolvePaths());
    expect(readHolder(file)).not.toBeNull();
    expect(process.listeners("exit")).toContain(releaseHeldLibrary);
    releaseHeldLibrary();
    expect(existsSync(file)).toBe(false);
  });

  it("opens at once past a holder left by an app that crashed before a restart", async () => {
    const paths = resolvePaths();
    writeFileSync(
      holderFile(paths),
      JSON.stringify({
        pid: process.pid,
        token: "crashed",
        host: "app",
        boot: Date.now() - uptime() * 1000 - 86_400_000,
      }),
    );
    /** A holder taken for alive would be waited on for a minute, past this test's time limit. */
    setLibraryHost("app", 60_000);
    await openLibrary();
    expect(readHolder(holderFile(paths))).toMatchObject({ host: "app" });
  });

  it("undoes an agent's unfinished write when the app takes the Library, so no later open replays it", async () => {
    await openLibrary();
    await executeBatch([create("edited")]);
    closeDb();
    const paths = resolvePaths();
    const info = join(paths.savesDir, "edited.info", "info.json");
    const original = readFileSync(info, "utf8");

    /** An agent that stopped after writing the Save's file and before committing. */
    const agent = await holdLibrary(holderFile(paths), "agent");
    if (!agent.held) throw new Error("The Library was free.");
    await prepareBatchJournal(paths.libraryRoot, "agent-batch", [
      {
        kind: "update",
        model: "save",
        id: "edited",
        before: { rating: null },
        patch: { rating: 5 },
      },
    ]);
    writeFileSync(info, JSON.stringify({ ...JSON.parse(original), rating: 5 }));

    setLibraryHost("app", 50);
    await openLibrary();
    expect(agent.lost()).toBe(true);
    expect(readFileSync(info, "utf8")).toBe(original);
    expect(readdirSync(join(paths.libraryRoot, ".transactions"))).toEqual([]);

    /** The person edits the same Save in Pond; the agent never comes back. */
    await inOpenLibrary(() =>
      executeBatch([
        {
          kind: "update",
          model: "save",
          id: "edited",
          before: { rating: null },
          patch: { rating: 3 },
        },
      ]),
    );
    const edited = readFileSync(info, "utf8");
    expect(edited).not.toBe(original);
    closeDb();
    await openLibrary();
    expect(readFileSync(info, "utf8")).toBe(edited);
  });

  it("waits for the file an agent is writing before it undoes that agent's write", async () => {
    await openLibrary();
    await executeBatch([create("late")]);
    closeDb();
    const paths = resolvePaths();
    const info = join(paths.savesDir, "late.info", "info.json");
    const original = readFileSync(info, "utf8");

    const agent = await holdLibrary(holderFile(paths), "agent");
    if (!agent.held) throw new Error("The Library was free.");
    await prepareBatchJournal(paths.libraryRoot, "agent-batch", [
      {
        kind: "update",
        model: "save",
        id: "late",
        before: { rating: null },
        patch: { rating: 5 },
      },
    ]);

    setLibraryHost("app", 50);
    let opening: Promise<unknown> | undefined;
    /** The agent is inside one file write when the app takes the Library, and finishes it afterwards. */
    await withFileLock(writeLockFile(paths), async () => {
      opening = openLibrary();
      await vi.waitFor(() => expect(agent.lost()).toBe(true));
      await new Promise((resolve) => {
        setTimeout(resolve, 200);
      });
      writeFileSync(
        info,
        JSON.stringify({ ...JSON.parse(original), rating: 5 }),
      );
    });
    await opening;
    expect(readFileSync(info, "utf8")).toBe(original);
    expect(readdirSync(join(paths.libraryRoot, ".transactions"))).toEqual([]);
  });

  it("opens the Library anyway when the agent's file write never ends", async () => {
    await openLibrary();
    closeDb();
    const paths = resolvePaths();
    const agent = await holdLibrary(holderFile(paths), "agent");
    if (!agent.held) throw new Error("The Library was free.");

    setLibraryHost("app", 50, 100);
    let opened = false;
    await withFileLock(writeLockFile(paths), async () => {
      await openLibrary();
      opened = true;
    });
    expect(opened).toBe(true);
    expect(readHolder(holderFile(paths))).toMatchObject({ host: "app" });
  });

  it("writes a visited Library's files with its write lock held", async () => {
    await openLibrary();
    await executeBatch([create("visited")]);
    closeDb();
    const paths = resolvePaths();
    const lock = writeLockFile(paths);
    const { db } = await openLibraryIndex(paths, { recover: true });
    const held: Array<boolean> = [];
    const alongside = () => void held.push(existsSync(lock));
    try {
      await guestLibrary.run(
        {
          paths,
          db,
          library: { id: paths.libraryId, name: "Visited" },
          lost: () => false,
        },
        () => executeBatch([rate(4, null)], { alongside }),
      );
      /** A read-only visit, and the process that keeps a Library, take no lock. */
      await guestLibrary.run(
        { paths, db, library: { id: paths.libraryId, name: "Visited" } },
        () => executeBatch([rate(5, 4)], { alongside }),
      );
    } finally {
      db.$raw.close();
    }
    expect(held).toEqual([true, false]);
    expect(existsSync(lock)).toBe(false);
  });

  it("takes the Library back when the host that took it closes it", async () => {
    setLibraryHost("server");
    await getDb();
    const paths = resolvePaths();
    const file = holderFile(paths);
    expect(await retakeLostLibrary()).toBe("held");

    /** The app opens the Library this server has. */
    const app = await holdLibrary(file, "app", { force: true });
    if (!app.held) throw new Error("The app could not take the Library.");
    expect(await retakeLostLibrary()).toBe("elsewhere");
    expect(readHolder(file)).toMatchObject({ host: "app" });

    /** What the app's unfinished write looks like on disk when it quits. */
    const journal = join(paths.libraryRoot, ".transactions", "in-flight");
    mkdirSync(journal, { recursive: true });
    app.release();
    expect(readHolder(file)).toBeNull();

    expect(await retakeLostLibrary()).toBe("retaken");
    expect(readHolder(file)).toMatchObject({
      pid: process.pid,
      host: "server",
    });
    expect(existsSync(journal)).toBe(false);
    expect(await retakeLostLibrary()).toBe("held");

    closeDb();
    expect(readHolder(file)).toBeNull();
  });

  it("takes the Library back by itself, without a write to prompt it", async () => {
    setLibraryHost("server");
    await getDb();
    const file = holderFile(resolvePaths());
    const app = await holdLibrary(file, "app", { force: true });
    if (!app.held) throw new Error("The app could not take the Library.");
    app.release();
    await vi.waitFor(
      () => expect(readHolder(file)).toMatchObject({ host: "server" }),
      { timeout: 4000, interval: 100 },
    );
  });

  it("leaves the Library with the host that took it once it closes here", async () => {
    setLibraryHost("server");
    await getDb();
    const file = holderFile(resolvePaths());
    const app = await holdLibrary(file, "app", { force: true });
    if (!app.held) throw new Error("The app could not take the Library.");
    closeDb();
    expect(readHolder(file)).toMatchObject({ host: "app" });
    expect(await retakeLostLibrary()).toBe("held");
    app.release();
  });

  it("refuses a read the app makes with no Library of its own, and records where it came from", async () => {
    setLibraryHost("app");
    await openLibrary();
    await expect(missedByTheApp()).rejects.toBeInstanceOf(
      UnplacedLibraryReadError,
    );
    await expect(missedByTheApp()).rejects.toBeInstanceOf(
      UnplacedLibraryReadError,
    );

    expect(reported("missedByTheApp")).toBe(2);
    const [read] = unplacedLibraryReads().filter((entry) =>
      entry.site.includes("missedByTheApp"),
    );
    expect(read?.site).toMatch(
      /^missedByTheApp \(lifecycle\.test\.ts:\d+:\d+\)/,
    );
    expect(read?.site).not.toMatch(/[\\/]/);
  });

  it("tells apart two callers that reach the index through the same function", async () => {
    setLibraryHost("app");
    await openLibrary();

    await expect(firstThroughShared()).rejects.toThrow();
    await expect(secondThroughShared()).rejects.toThrow();

    const trails = unplacedLibraryReads()
      .map((read) => read.site)
      .filter((site) => site.startsWith("sharedByTwoCallers"));
    expect(trails.some((site) => site.includes("firstThroughShared"))).toBe(
      true,
    );
    expect(trails.some((site) => site.includes("secondThroughShared"))).toBe(
      true,
    );
  });

  it("answers a call for the Library shown that came before any was open, without a report", async () => {
    setLibraryHost("app");

    const db = await inShownLibrary(askedBeforeItOpened);

    expect(db.$raw.open).toBe(true);
    expect(shownLibrary()?.db).toBe(db);
    expect(reported("askedBeforeItOpened")).toBe(0);
  });

  it("refuses a read that left the call it came from, also before a Library is open", async () => {
    setLibraryHost("app");

    await expect(
      inShownLibrary(() => outsideLibrary(leftItsCall)),
    ).rejects.toBeInstanceOf(UnplacedLibraryReadError);

    expect(reported("leftItsCall")).toBe(1);
  });

  it("writes the shown Library's metadata from a change that runs outside any Library", async () => {
    setLibraryHost("app");
    const root = (await openLibrary()).paths.libraryRoot;
    const before = unplacedLibraryReads().length;
    rmSync(join(root, "organization.json"), { force: true });

    await serializeLocationChange(() => flushPortableMetadata());

    expect(existsSync(join(root, "organization.json"))).toBe(true);
    expect(unplacedLibraryReads()).toHaveLength(before);
  });

  it("merges another Library into the shown one from a change that runs outside any Library", async () => {
    setLibraryHost("app");
    await openLibrary();
    const second = secondLibrary().libraryRoot;
    mkdirSync(join(second, "trash"), { recursive: true });
    writeBundleJson(join(second, "organization.json"), {
      folders: [
        {
          id: "from-second",
          parent_id: null,
          name: "From Second",
          color: null,
          sort_order: 0,
          created_at: 1,
        },
      ],
      views: [],
    });
    const before = unplacedLibraryReads().length;

    await serializeLocationChange(() => mergeIntoShownLibrary(second));

    const names = await inShownLibrary(async () =>
      (await listFolders()).map((folder) => folder.name),
    );
    expect(names).toContain("From Second");
    expect(unplacedLibraryReads()).toHaveLength(before);
  });

  it("answers a read the app makes inside a Library, and opening the one it shows", async () => {
    setLibraryHost("app");
    const before = unplacedLibraryReads().length;
    const { db } = await openLibrary();
    expect(await inOpenLibrary(placedInTheApp)).toBe(db);
    expect(await inShownLibrary(placedInTheApp)).toBe(db);

    expect(reported("placedInTheApp")).toBe(0);
    expect(unplacedLibraryReads()).toHaveLength(before);
  });

  it.each(["agent", "server"] as const)(
    "answers a read with no Library from the one open, in a process that only ever opens one: %s",
    async (host) => {
      setLibraryHost(host);
      expect((await onlyOneLibrary()).$raw.open).toBe(true);

      expect(reported("onlyOneLibrary")).toBe(0);
    },
  );

  it("holds nothing after an agent's MCP server opens the Library", async () => {
    await getDb();
    expect(readHolder(holderFile(resolvePaths()))).toBeNull();
  });

  it("leaves a write in progress alone when another process holds the Library", async () => {
    const paths = resolvePaths();
    /** What a holder's unfinished write looks like on disk. */
    const journal = join(paths.libraryRoot, ".transactions", "in-flight");
    mkdirSync(journal, { recursive: true });
    writeFileSync(
      holderFile(paths),
      JSON.stringify({ pid: process.pid, token: "the-app", host: "app" }),
    );

    await getDb();
    expect(existsSync(journal)).toBe(true);

    closeDb();
    rmSync(holderFile(paths));
    await getDb();
    expect(existsSync(journal)).toBe(false);
  });
});
