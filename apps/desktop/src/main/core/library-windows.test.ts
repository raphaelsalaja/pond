import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sandboxAppPaths } from "../app-paths";
import {
  besideLibrary,
  closeDb,
  closeLibraryBeside,
  getDb,
  LibraryOpenBesideError,
  openLibrary,
  setLibraryHost,
} from "../database/lifecycle";
import {
  guardLocationChanges,
  LOCATION_CHANGES,
  locationPaths,
} from "../ipc/queries/library-location-guard";
import type { LocationChange } from "../ipc/queries/library-location-guard";
import type { QueryParams } from "../ipc/queries/params";
import {
  besideLibraryOfWindow,
  forgetWindowLibrary,
  showLibraryInWindow,
} from "../lib/window-libraries";
import { invalidatePaths, resolvePaths } from "../paths";
import { executeBatch } from "./executor";
import { holderFile, holdLibrary, writeLockFile } from "./library-holder";
import { runLibraryTransfer } from "./library-transfers";
import { createLibraryWindows } from "./library-windows";
import type { LibraryWindow } from "./library-windows";
import { inLibraryBeside, inShownLibrary } from "./open-library";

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

/** Each change but a switch and a rename, naming this Library's folder the way its query does. */
function changesNaming(folder: string): Array<[LocationChange, QueryParams]> {
  return [
    [
      "library.createAt",
      { path: dirname(folder), name: basename(folder, ".pond") },
    ],
    ["library.move", { path: folder }],
    ["library.backupTo", { path: folder.replace(/\.pond$/, "") }],
    [
      "library.restoreBackup",
      { source: join(dirname(folder), "Backup.pond"), destination: folder },
    ],
    ["library.mergeFrom", { source: folder }],
  ];
}

function switchingTo(folder: string): [LocationChange, QueryParams] {
  return ["library.switchTo", { path: folder }];
}

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A window as the app sees one, which records what was done to it. */
function windowFor(contentsId: number) {
  const done: Array<string> = [];
  let destroyed = false;
  const window: LibraryWindow = {
    isDestroyed: () => destroyed,
    isMinimized: () => false,
    restore: () => done.push("restore"),
    show: () => done.push("show"),
    focus: () => done.push("focus"),
    close: () => {
      destroyed = true;
      done.push("close");
    },
    webContents: { id: contentsId, reload: () => done.push("reload") },
  };
  return { window, done };
}

describe.skipIf(!nativeAvailable())("a second Library's window", () => {
  let root = "";
  let appData = "";
  let nextContentsId = 0;
  let opened: Array<{
    libraryId: string;
    done: Array<string>;
    bounds: Bounds | null;
  }> = [];
  let moved: ((libraryId: string, bounds: Bounds) => void) | null = null;
  let firstShown = 0;
  let quitting = false;
  let closed: ((libraryId: string) => Promise<void>) | null = null;
  const windows = new Map<string, LibraryWindow>();

  function libraryAt(name: string, id: string): string {
    const folder = join(root, `${name}.pond`);
    mkdirSync(join(folder, "items"), { recursive: true });
    writeFileSync(join(folder, "metadata.json"), JSON.stringify({ id, name }));
    return folder;
  }

  function libraryWindows() {
    return createLibraryWindows({
      appData: () => appData,
      shownRoot: () => join(root, "Open.pond"),
      windows,
      openWindow: async (libraryId, place) => {
        nextContentsId += 1;
        const { window, done } = windowFor(nextContentsId);
        showLibraryInWindow(nextContentsId, libraryId);
        windows.set(libraryId, window);
        opened.push({ libraryId, done, bounds: place.bounds });
        closed = place.onClosed;
        moved = place.onMoved;
        return window;
      },
      showFirstWindow: () => {
        firstShown += 1;
      },
      download: async () => {},
      scan: async () => {},
      closePreviews: () => {},
      stopMessages: async () => {},
      quitting: () => quitting,
      warn: () => {},
    });
  }

  function remembered(): Array<string> {
    const file = join(appData, "library-windows.json");
    if (!existsSync(file)) return [];
    const stored: { paths: Array<string> } = JSON.parse(
      readFileSync(file, "utf8"),
    );
    return stored.paths;
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-windows-"));
    vi.stubEnv("POND_SANDBOX", root);
    appData = sandboxAppPaths(root).userData;
    invalidatePaths();
    resolvePaths(join(root, "Open.pond"), appData);
    setLibraryHost("app");
    await openLibrary();
    nextContentsId = 0;
    opened = [];
    firstShown = 0;
    quitting = false;
    moved = null;
    windows.clear();
  });
  afterEach(async () => {
    for (let id = 1; id <= nextContentsId; id += 1) forgetWindowLibrary(id);
    await Promise.all(
      ["second", "third", "taken"].map((id) => closeLibraryBeside(id)),
    );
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

  it("opens one window for a Library asked for twice at once, then brings it forward", async () => {
    const second = libraryAt("Second", "second");
    const all = libraryWindows();

    const results = await Promise.all([all.open(second), all.open(second)]);

    expect(results).toEqual([
      { ok: true, path: second },
      { ok: true, path: second },
    ]);
    expect(opened.map((window) => window.libraryId)).toEqual(["second"]);
    expect(besideLibrary("second")?.lost()).toBe(false);

    expect(await all.open(second)).toEqual({ ok: true, path: second });
    expect(opened).toHaveLength(1);
    expect(opened[0]?.done).toEqual(["show", "focus"]);
    expect(remembered()).toEqual([second]);
  });

  it("brings the first window forward for the Library it shows, and never opens that one twice", async () => {
    const all = libraryWindows();

    expect(await all.open(join(root, "Open.pond"))).toMatchObject({ ok: true });

    expect(firstShown).toBe(1);
    expect(opened).toEqual([]);
  });

  it("refuses to show in the first window a Library a second window has open", async () => {
    const second = libraryAt("Second", "second");
    const all = libraryWindows();
    await all.open(second);

    expect(all.bringForward(second)).toBe(true);
    expect(opened[0]?.done).toEqual(["show", "focus"]);

    /** Past that check, two indexes on one Library would each undo the other's writes. */
    closeDb();
    invalidatePaths();
    resolvePaths(second, appData);
    await expect(openLibrary()).rejects.toBeInstanceOf(LibraryOpenBesideError);
    expect(besideLibrary("second")?.lost()).toBe(false);
  });

  it("switches the Library a second window shows and leaves the first window's alone", async () => {
    const second = libraryAt("Second", "second");
    const third = libraryAt("Third", "third");
    const all = libraryWindows();
    await all.open(second);
    await inShownLibrary(() => executeBatch([create("in-first")]));
    await inLibraryBeside("second", () => executeBatch([create("in-second")]));

    expect(await all.switchWindow(1, third)).toEqual({ ok: true, path: third });

    expect(besideLibraryOfWindow(1)).toBe("third");
    expect(opened[0]?.done).toEqual(["reload"]);
    expect([...windows.keys()]).toEqual(["third"]);
    expect(remembered()).toEqual([third]);
    expect(await inShownLibrary(async () => resolvePaths().libraryRoot)).toBe(
      join(root, "Open.pond"),
    );
    expect(besideLibrary("second")).toBeNull();

    /** The Library the first window shows comes forward instead of opening twice. */
    expect(await all.switchWindow(1, join(root, "Open.pond"))).toEqual({
      ok: false,
      reason: "cancelled",
    });
    expect(firstShown).toBe(1);
    expect(besideLibraryOfWindow(1)).toBe("third");
  });

  it("closes a window's Library once the window closes, and keeps it for the next launch only when quitting", async () => {
    const second = libraryAt("Second", "second");
    const third = libraryAt("Third", "third");
    const all = libraryWindows();
    await all.open(second);
    await all.open(third);
    expect(remembered()).toEqual([second, third]);

    /** Asked for just before the window closed, the edit is still written. */
    const edit = inLibraryBeside("third", () => executeBatch([create("last")]));
    windows.delete("third");
    await closed?.("third");
    await expect(edit).resolves.toHaveLength(1);
    expect(remembered()).toEqual([second]);
    expect(besideLibrary("third")).toBeNull();

    /** Quitting takes no write lock: one held elsewhere is not waited for, and none is left behind. */
    const lock = writeLockFile({
      indexesDir: join(appData, "indexes"),
      libraryId: "second",
    });
    writeFileSync(lock, `${process.pid} held-elsewhere`);
    quitting = true;
    windows.delete("second");
    await closed?.("second");
    expect(remembered()).toEqual([second]);
    expect(besideLibrary("second")).toBeNull();
    expect(readFileSync(lock, "utf8")).toBe(`${process.pid} held-elsewhere`);
    rmSync(lock);
  });

  it("ends a Library's import before its window's close shuts the index, and starts clean when it opens again", async () => {
    const second = libraryAt("Second", "second");
    const all = libraryWindows();
    await all.open(second);
    const started = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    const importing = inLibraryBeside("second", () =>
      runLibraryTransfer(async () => {
        started.resolve();
        await go.promise;
        return executeBatch([create("imported")]);
      }),
    );
    await started.promise;
    windows.delete("second");
    const closing = closed?.("second");

    /** Nothing new starts in a Library that is closing, and its index stays open for the import. */
    await expect(
      inLibraryBeside("second", () => runLibraryTransfer(async () => "late")),
    ).rejects.toThrow("The library is changing.");
    expect(besideLibrary("second")).not.toBeNull();
    /**
     * Asked for again while the import ends, by either window, the Library is refused with
     * the reason and nothing waits. The first window stays on its own Library, at work.
     */
    const refusal =
      "This Library is still finishing an import. Try again when it is done.";
    await expect(all.open(second)).resolves.toEqual({
      ok: false,
      error: refusal,
    });
    expect(await all.inTheWay([second])).toBe(refusal);
    expect(await all.inTheWay([join(second, "items")])).toBe(refusal);
    /** The folder that holds it, and a Library beside it, are nobody's. */
    expect(await all.inTheWay([root])).toBeNull();
    expect(await all.inTheWay([join(root, "Elsewhere.pond")])).toBeNull();
    await expect(
      inShownLibrary(() => executeBatch([create("still-here")])),
    ).resolves.toHaveLength(1);

    /** With the import over, a change that names the Library waits for its close and goes on. */
    go.resolve();
    await expect(importing).resolves.toHaveLength(1);
    expect(await all.inTheWay([second])).toBeNull();
    expect(besideLibrary("second")).toBeNull();
    await closing;
    await expect(all.open(second)).resolves.toEqual({ ok: true, path: second });

    await expect(
      inLibraryBeside("second", () => runLibraryTransfer(async () => "again")),
    ).resolves.toBe("again");
    expect(
      await inLibraryBeside("second", async () =>
        (await getDb()).select().from(saves).all(),
      ),
    ).toHaveLength(1);
  });

  it("refuses each change of the first window's Library that names one another window has, before the change runs", async () => {
    const second = libraryAt("Second", "second");
    const third = libraryAt("Third", "third");
    const all = libraryWindows();
    await all.open(second);
    await all.open(third);
    /** The third Library's window closes while an import is ending in it. */
    const started = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    const importing = inLibraryBeside("third", () =>
      runLibraryTransfer(async () => {
        started.resolve();
        await go.promise;
      }),
    );
    await started.promise;
    windows.delete("third");
    const closing = closed?.("third");

    const change = guardLocationChanges(all.inTheWay);
    const ran: Array<LocationChange> = [];
    const attempt = (name: LocationChange, params: QueryParams) =>
      change(name, params, async () => {
        ran.push(name);
        return "ran";
      });
    try {
      for (const [name, params] of changesNaming(second)) {
        await expect(attempt(name, params)).rejects.toThrow(
          "This Library is open in another window. Close that window, then try again.",
        );
      }
      for (const [name, params] of [
        ...changesNaming(third),
        switchingTo(third),
      ]) {
        await expect(attempt(name, params)).rejects.toThrow(
          "This Library is still finishing an import. Try again when it is done.",
        );
      }
      expect(ran).toEqual([]);

      /** A switch to a Library a window shows goes on: it brings that window forward. */
      await expect(attempt(...switchingTo(second))).resolves.toBe("ran");
      /** A name is not a folder, and a new Library beside an open one is in nobody's way. */
      expect(locationPaths("library.rename", { name: "Second" })).toEqual([]);
      await expect(attempt("library.rename", { name: "Second" })).resolves.toBe(
        "ran",
      );
      await expect(
        attempt("library.createAt", { path: root, name: "Fourth" }),
      ).resolves.toBe("ran");
      expect(ran).toEqual([
        "library.switchTo",
        "library.rename",
        "library.createAt",
      ]);
      expect(
        new Set([...changesNaming(second).map(([name]) => name), ...ran]),
      ).toEqual(new Set(LOCATION_CHANGES));
    } finally {
      go.resolve();
      await importing;
      await closing;
    }
  });

  it("reopens the remembered windows, skipping a Library that is gone or in use elsewhere", async () => {
    const second = libraryAt("Second", "second");
    const taken = libraryAt("Taken", "taken");
    const gone = join(root, "Gone.pond");
    writeFileSync(
      join(appData, "library-windows.json"),
      JSON.stringify({ paths: [gone, taken, second] }),
    );
    const elsewhere = await holdLibrary(
      holderFile({ indexesDir: join(appData, "indexes"), libraryId: "taken" }),
      "server",
    );
    if (!elsewhere.held) throw new Error("The Library was already held.");
    try {
      await libraryWindows().restore();

      expect(opened.map((window) => window.libraryId)).toEqual(["second"]);
      expect(besideLibrary("taken")).toBeNull();
      expect(remembered()).toEqual([second]);
    } finally {
      elsewhere.release();
    }
  });

  it("reopens a second window where it was left, and where it stayed through a switch", async () => {
    const second = libraryAt("Second", "second");
    const third = libraryAt("Third", "third");
    const place = { x: 300, y: 200, width: 900, height: 700 };
    const all = libraryWindows();
    await all.open(second);
    expect(opened[0]?.bounds).toBeNull();

    moved?.("second", place);
    await all.switchWindow(1, third);
    quitting = true;
    windows.delete("third");
    await closed?.("third");

    quitting = false;
    await libraryWindows().restore();
    expect(opened[1]).toMatchObject({ libraryId: "third", bounds: place });
    await libraryWindows().open(second);
    expect(opened[2]).toMatchObject({ libraryId: "second", bounds: place });
  });

  it("closes the window of a Library whose folder is gone", async () => {
    const second = libraryAt("Second", "second");
    const all = libraryWindows();
    await all.open(second);

    expect(all.closeIfFolderGone("second")).toBe(false);
    rmSync(second, { recursive: true, force: true });
    expect(all.closeIfFolderGone("second")).toBe(true);
    expect(opened[0]?.done).toEqual(["close"]);
  });
});
