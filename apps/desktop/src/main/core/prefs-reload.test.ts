import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeepPartial, Prefs } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closeDb, getGlobalDb } from "../db";
import { writeLibraryPointer } from "../lib/library-pointer";
import { invalidatePaths, libraryRoot } from "../paths";
import {
  resumeLibraryTransfers,
  stopLibraryTransfers,
} from "./library-transfers";
import {
  getPrefs,
  invalidatePrefs,
  reloadLibraryPrefs,
  setPrefs,
  subscribePrefs,
} from "./prefs";
import {
  mergePondSlice,
  readBundlePondPrefs,
  writeBundlePondPrefs,
} from "./prefs-scope";
import type { PondPrefs } from "./prefs-scope";
import { watchLibraryChanges } from "./scan";
import { createAccount, getAccount, patchAccount } from "./sync/accounts";
import {
  createWatch,
  listWatches,
  patchWatch,
  patchWatchSync,
  removeWatch,
} from "./sync/watches";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** Stands in for another Mac: it changes the file this one already read. */
const writeElsewhere = (folderViews: DeepPartial<PondPrefs["folderViews"]>) => {
  writeBundlePondPrefs(
    mergePondSlice(readBundlePondPrefs() ?? {}, { folderViews }),
  );
};

describe.skipIf(!nativeSqliteAvailable())("Library settings reload", () => {
  let dir = "";
  let library = "";
  let unsubscribe: (() => void) | undefined;
  const heard: Array<Prefs> = [];

  const settingsFile = () => join(library, "settings.json");

  const arranged = { sortKey: "manual", manualOrder: ["two", "one"] };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-prefs-reload-"));
    app.setPath("userData", join(dir, "app"));
    app.setPath("home", dir);
    app.setPath("downloads", dir);
    invalidatePaths();
  });

  beforeEach(async () => {
    library = join(dir, `Library ${Math.random().toString(36).slice(2)}.pond`);
    mkdirSync(library, { recursive: true });
    writeLibraryPointer(library);
    invalidatePaths();
    invalidatePrefs();
    await setPrefs({ folderViews: { a: { zoom: 130 } } });
    heard.length = 0;
    unsubscribe = subscribePrefs((prefs) => heard.push(prefs));
  });

  afterEach(async () => {
    unsubscribe?.();
    rmSync(join(app.getPath("userData"), "library-location.json"), {
      force: true,
    });
    rmSync(library, { recursive: true, force: true });
    (await getGlobalDb()).$raw.exec("DELETE FROM settings");
    invalidatePaths();
    invalidatePrefs();
  });

  afterAll(async () => {
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(dir, { recursive: true, force: true });
  });

  it("applies folder settings another Mac wrote, and tells windows once", async () => {
    writeElsewhere({ a: arranged });

    expect(await reloadLibraryPrefs()).toBe(true);
    expect((await getPrefs()).folderViews.a).toMatchObject(arranged);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.folderViews.a).toMatchObject(arranged);

    expect(await reloadLibraryPrefs()).toBe(false);
    expect(heard).toHaveLength(1);
  });

  it("stays quiet when its own write comes back from the watcher", async () => {
    await setPrefs({ folderViews: { a: { zoom: 200 } } });
    heard.length = 0;

    expect(await reloadLibraryPrefs()).toBe(false);
    expect(heard).toEqual([]);
  });

  it("keeps the order another Mac wrote when this one changes the zoom", async () => {
    writeElsewhere({ a: arranged });

    await setPrefs({ folderViews: { a: { zoom: 200 } } });

    expect((await getPrefs()).folderViews.a).toMatchObject({
      ...arranged,
      zoom: 200,
    });
  });

  it("leaves settings alone while the file is still arriving or gone", async () => {
    writeFileSync(settingsFile(), '{"data":{"folderViews":');
    expect(await reloadLibraryPrefs()).toBe(false);

    rmSync(settingsFile());
    expect(await reloadLibraryPrefs()).toBe(false);

    expect((await getPrefs()).folderViews.a?.zoom).toBe(130);
    expect(heard).toEqual([]);
  });

  it("keeps every change when Watches and Accounts change at the same moment", async () => {
    const [kept, removed] = await Promise.all([
      createWatch({ source: "arena", handle: "kept" }),
      createWatch({ source: "arena", handle: "removed" }),
    ]);
    expect(await listWatches()).toHaveLength(2);

    await Promise.all([
      removeWatch(removed.id),
      patchWatchSync(removed.id, { lastError: "late" }),
      patchWatchSync(kept.id, { lastError: "busy" }),
      patchWatch(kept.id, { label: "Kept" }),
    ]);
    expect(await listWatches()).toMatchObject([
      { id: kept.id, label: "Kept", sync: { lastError: "busy" } },
    ]);

    const [first, second] = await Promise.all([
      createAccount({ source: "arena", handle: "first" }),
      createAccount({ source: "arena", handle: "second" }),
    ]);
    await Promise.all([
      patchAccount(first.id, { label: "First" }),
      patchAccount(second.id, { label: "Second" }),
    ]);
    expect((await getAccount(first.id))?.label).toBe("First");
    expect((await getAccount(second.id))?.label).toBe("Second");
  });

  it.skipIf(process.platform !== "darwin" && process.platform !== "win32")(
    "follows settings.json while Pond runs",
    async () => {
      const stop = watchLibraryChanges(libraryRoot(), () => {});
      try {
        /** The OS can start watching a moment late, so the write repeats, slower than the watcher's quiet period. */
        await vi.waitFor(
          () => {
            writeElsewhere({ a: arranged });
            expect(heard.at(-1)?.folderViews.a).toMatchObject(arranged);
          },
          { timeout: 4500, interval: 1200 },
        );
      } finally {
        stop();
        /** Applying a change opens the Library's index, and Windows can't delete an open file. */
        await stopLibraryTransfers();
        closeDb();
        resumeLibraryTransfers();
      }
    },
  );
});
