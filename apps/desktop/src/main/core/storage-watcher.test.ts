import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import Database from "better-sqlite3";
import { app } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { getGlobalDb } from "../db";
import { writeBundleJson } from "../lib/library-config";
import { writeLibraryPointer } from "../lib/library-pointer";
import { invalidatePaths } from "../paths";
import { invalidatePrefs } from "./prefs";
import { getStorageSnapshot, invalidateStorageSnapshot } from "./storage-stats";
import {
  getStorageGuardState,
  startStorageWatcher,
  stopStorageWatcher,
} from "./storage-watcher";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** What the app does to the guard when the user opens another Library. */
async function switchTo(root: string): Promise<void> {
  stopStorageWatcher();
  writeLibraryPointer(root);
  invalidatePaths();
  invalidatePrefs();
  invalidateStorageSnapshot();
  await startStorageWatcher();
}

/** Waits for the guard to report the open Library's size, and gives that size. */
async function measured(): Promise<number> {
  const { pondBytes } = await getStorageSnapshot();
  await vi.waitFor(() =>
    expect(getStorageGuardState().pondBytes).toBe(pondBytes),
  );
  return pondBytes;
}

describe.skipIf(!nativeSqliteAvailable())("the storage guard", () => {
  let dir = "";

  /** A Library holding one file of this size, with its guard on or off. */
  const library = (name: string, bytes: number, guardsEnabled: boolean) => {
    const root = join(dir, `${name}.pond`);
    mkdirSync(join(root, "items"), { recursive: true });
    writeFileSync(join(root, "items", "file.bin"), Buffer.alloc(bytes));
    writeBundleJson(join(root, "settings.json"), {
      storage: { guardsEnabled, watchIntervalMinutes: 1, maxLibraryGb: 1 },
    });
    return root;
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-storage-guard-"));
    app.setPath("userData", join(dir, "app"));
    app.setPath("home", dir);
    invalidatePaths();
  });

  afterEach(() => {
    stopStorageWatcher();
    rmSync(join(app.getPath("userData"), "library-location.json"), {
      force: true,
    });
    invalidatePaths();
    invalidatePrefs();
    invalidateStorageSnapshot();
  });

  afterAll(async () => {
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(dir, { recursive: true, force: true });
  });

  it("drops the last Library's size when the next Library has its guard off", async () => {
    await switchTo(library("Guarded", 50_000, true));
    const first = await measured();
    expect(first).toBeGreaterThanOrEqual(50_000);

    await switchTo(library("Unguarded", 20_000, false));

    expect(getStorageGuardState()).toMatchObject({
      pondBytes: 0,
      capBytes: null,
    });
  });

  it("reports the next Library's own size when its guard is on", async () => {
    await switchTo(library("First", 50_000, true));
    const first = await measured();

    await switchTo(library("Second", 20_000, true));

    expect(getStorageGuardState().pondBytes).not.toBe(first);
    const second = await measured();
    expect(second).toBeGreaterThanOrEqual(20_000);
    expect(second).toBeLessThan(first);
  });

  it("drops a measurement that was still running when its Library closed", async () => {
    const guarded = library("Slow", 50_000, true);
    for (let index = 0; index < 40; index += 1) {
      mkdirSync(join(guarded, "items", `folder-${index}`));
      writeFileSync(join(guarded, "items", `folder-${index}`, "file.bin"), "x");
    }
    writeLibraryPointer(guarded);
    invalidatePaths();
    invalidatePrefs();
    await startStorageWatcher();
    /** The guard is now measuring this Library. Its answer is the snapshot's. */
    const running = getStorageSnapshot();

    stopStorageWatcher();
    await running;
    await nextTurn();

    expect(getStorageGuardState().pondBytes).toBe(0);
  });
});
