import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settings } from "@pond/schema/db";
import type { WatchedFolder } from "@pond/schema/db";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sandboxAppPaths } from "../app-paths";
import { closeDb, getDb, getGlobalDb } from "../db";
import {
  invalidatePaths,
  libraryId,
  libraryRoot,
  resolvePaths,
} from "../paths";
import { createAutoImport } from "./auto-import-runtime";
import {
  getPrefs,
  invalidatePrefs,
  readAllWatchedFolders,
  setPrefs,
} from "./prefs";
import { recordRecentLibrary } from "./recent-libraries";
import { adoptWatchedFolders, foldersToClaim } from "./watched-folder-owners";
import { addWatchedFolder, removeWatchedFolder } from "./watched-folders";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** Lets the test move the watcher's clock, so a scan due in a second runs now. */
const WATCHER_CLOCK = ["Date", "setInterval", "clearInterval"] as const;

/** Waits for what the watcher's scans bring about, moving its clock a second on at each look. */
function scanned<T>(check: () => T | Promise<T>): Promise<T> {
  return vi.waitFor(
    () => {
      vi.advanceTimersByTime(1000);
      return check();
    },
    { timeout: 5000, interval: 10 },
  );
}

function folder(id: string, path: string): WatchedFolder {
  return { id, path, enabled: true, mode: "copy", label: null };
}

/** Settings as a Pond from before folders had an owner left them. */
async function storeUnowned(folders: Array<WatchedFolder>): Promise<void> {
  const prefs = {
    version: 3,
    app: { autoImport: { folders } },
    pending: null,
  };
  (await getGlobalDb())
    .insert(settings)
    .values({ id: "singleton", prefs })
    .onConflictDoUpdate({ target: settings.id, set: { prefs } })
    .run();
  invalidatePrefs();
}

describe("which Library takes a folder saved before folders had an owner", () => {
  const nothing = { folderIds: new Set<string>(), files: [] };
  const inbox = folder("inbox", join(tmpdir(), "Inbox"));

  it("takes a folder the open Library has imported from", () => {
    const logged = { folderIds: new Set(["inbox"]), files: [] };
    const files = {
      folderIds: new Set<string>(),
      files: [join(inbox.path, "shot.png")],
    };

    expect(foldersToClaim([inbox], logged, [])).toEqual(new Set(["inbox"]));
    expect(foldersToClaim([inbox], files, [])).toEqual(new Set(["inbox"]));
  });

  it("leaves a folder only another Library has imported from to that Library", () => {
    const other = { folderIds: new Set(["inbox"]), files: [] };

    expect(foldersToClaim([inbox], nothing, [other])).toEqual(new Set());
  });

  it("takes a folder both Libraries have imported from, since it is the one open", () => {
    const record = { folderIds: new Set(["inbox"]), files: [] };

    expect(foldersToClaim([inbox], record, [record])).toEqual(
      new Set(["inbox"]),
    );
  });

  it("takes a folder no Library has imported from", () => {
    expect(foldersToClaim([inbox], nothing, [nothing])).toEqual(
      new Set(["inbox"]),
    );
  });

  it("never takes a folder that has an owner", () => {
    const owned = { ...inbox, libraryId: "another" };
    const record = { folderIds: new Set(["inbox"]), files: [] };

    expect(foldersToClaim([owned], record, [])).toEqual(new Set());
  });
});

describe.skipIf(!nativeAvailable())("a watched folder's Library", () => {
  let root = "";
  let appData = "";
  let first = "";
  let next = "";
  let imported: Array<string> = [];

  /** The app's watcher, importing into a list that names the Library each file went to. */
  const autoImport = createAutoImport({
    libraryRoot,
    readFolders: async () => (await getPrefs()).autoImport.folders,
    async writeFolders(folders) {
      await setPrefs({ autoImport: { folders: [...folders] } });
    },
    async ingest({ path }) {
      imported.push(`${await readFile(path, "utf8")} into ${libraryRoot()}`);
      return { ok: true, id: `save-${imported.length}` };
    },
    async trash() {},
    async imported() {},
  });

  /** What a Library switch does to the watcher, the index and the paths. */
  async function open(library: string): Promise<void> {
    await autoImport.stop();
    closeDb();
    invalidatePaths();
    resolvePaths(library, appData);
    await getDb();
    await adoptWatchedFolders();
    await autoImport.start();
  }

  function inbox(name: string, contents: string): string {
    const directory = join(root, "Inbox");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, name), contents);
    return directory;
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-folder-library-"));
    vi.stubEnv("POND_SANDBOX", root);
    appData = sandboxAppPaths(root).userData;
    first = join(root, "First.pond");
    next = join(root, "Next.pond");
    imported = [];
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(first, appData);
    await getDb();
    /** `global.db` stays open for the whole run, so each test starts it with no settings. */
    (await getGlobalDb()).$raw.exec("DELETE FROM settings");
    invalidatePrefs();
  });

  afterEach(async () => {
    await autoImport.stop();
    vi.useRealTimers();
    closeDb();
    invalidatePaths();
    invalidatePrefs();
    vi.unstubAllEnvs();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("imports only into the Library a folder was added in, and catches up when that Library opens again", async () => {
    const directory = inbox("one.txt", "one");
    vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });
    await autoImport.edit((folders) => addWatchedFolder(folders, directory));
    await scanned(() => expect(imported).toEqual([`one into ${first}`]));

    await open(next);
    inbox("two.txt", "two");

    expect((await autoImport.status()).folders).toEqual([]);
    expect((await getPrefs()).autoImport.folders).toEqual([]);

    await open(first);

    await scanned(() =>
      expect(imported).toEqual([`one into ${first}`, `two into ${first}`]),
    );
  });

  it("keeps each Library's folders when the other's change", async () => {
    const mine = inbox("one.txt", "one");
    await setPrefs({ autoImport: { folders: [folder("mine", mine)] } });
    const firstId = libraryId();
    await open(next);
    await setPrefs({
      autoImport: { folders: [folder("theirs", join(root, "Elsewhere"))] },
    });
    await autoImport.edit((folders) => removeWatchedFolder(folders, "theirs"));

    expect((await getPrefs()).autoImport.folders).toEqual([]);
    expect(await readAllWatchedFolders()).toEqual([
      { ...folder("mine", mine), libraryId: firstId },
    ]);
  });

  it("gives a folder saved without an owner to the Library that imported from it", async () => {
    const directory = inbox("one.txt", "one");
    await open(next);
    writeFileSync(
      join(next, "auto-import-log.json"),
      JSON.stringify({
        entries: [{ at: 1, name: "one.txt", mode: "copy", ok: true }],
      }),
    );
    recordRecentLibrary(join(appData, "recent-libraries.json"), next);
    await storeUnowned([folder("watched-folder", directory)]);
    vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });

    await open(first);

    expect((await getPrefs()).autoImport.folders).toEqual([]);
    expect(await readAllWatchedFolders()).toEqual([
      folder("watched-folder", directory),
    ]);

    await open(next);

    expect((await getPrefs()).autoImport.folders).toEqual([
      { ...folder("watched-folder", directory), libraryId: libraryId() },
    ]);
    await scanned(() => expect(imported).toEqual([`one into ${next}`]));
  });

  it("keeps a folder no Library has imported from working in the Library open at the time", async () => {
    const directory = inbox("one.txt", "one");
    await storeUnowned([folder("fresh", directory)]);
    vi.useFakeTimers({ toFake: [...WATCHER_CLOCK] });

    await open(first);
    const owner = libraryId();
    await scanned(() => expect(imported).toEqual([`one into ${first}`]));
    await open(next);

    expect(await readAllWatchedFolders()).toEqual([
      { ...folder("fresh", directory), libraryId: owner },
    ]);
    expect((await getPrefs()).autoImport.folders).toEqual([]);
  });
});
