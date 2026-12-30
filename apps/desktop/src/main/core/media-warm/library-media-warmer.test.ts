import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaIndexPauseReason } from "../../../shared/media-index";
import { wrapSqlite } from "../../database/client";
import { migratePond } from "../../database/migrations";
import { createLibraryMediaWarmer } from "./library-media-warmer";
import type { LibraryMediaWarmer } from "./library-media-warmer";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

interface TestLibrary {
  sqlite: Database.Database;
  /** The Saves this Library's warmer asked to have a blurhash made for. */
  hashed: Array<string>;
  warmer: LibraryMediaWarmer;
}

/** A Save with one image and no blurhash yet, which the warmer prepares. */
function addImage(library: TestLibrary, id: string) {
  library.sqlite
    .prepare(
      "INSERT INTO saves (id, source, source_id, url, title, status, files) VALUES (?, 'local', ?, '', ?, 'complete', ?)",
    )
    .run(
      id,
      id,
      id,
      JSON.stringify([{ path: "a.png", kind: "image", sha256: "", size: 4 }]),
    );
}

describe.skipIf(!nativeSqliteAvailable())("a Library's media warmer", () => {
  let libraries: Array<TestLibrary>;
  let pause: MediaIndexPauseReason | null;
  /** Set to keep each blurhash that is asked for from finishing until it is resolved. */
  let hold: PromiseWithResolvers<void> | null;

  function open(): TestLibrary {
    const sqlite = new Database(":memory:");
    migratePond(sqlite);
    const hashed: Array<string> = [];
    const warmer = createLibraryMediaWarmer({
      library: { db: wrapSqlite(sqlite) },
      pauseReason: () => pause,
      ensurePoster: async () => {},
      writeBlurhash: async (save) => {
        hashed.push(save.id);
        await hold?.promise;
      },
    });
    const library = { sqlite, hashed, warmer };
    libraries.push(library);
    return library;
  }

  beforeEach(() => {
    libraries = [];
    pause = null;
    hold = null;
  });

  afterEach(() => {
    hold?.resolve();
    vi.useRealTimers();
    for (const library of libraries) {
      library.warmer.stop();
      library.sqlite.close();
    }
  });

  it("prepares the Saves of the Library it was made for, and reports only its own progress", async () => {
    const one = open();
    const two = open();
    addImage(one, "in-one");
    addImage(two, "in-two");
    one.warmer.start();
    await vi.waitFor(() =>
      expect(one.warmer.snapshot()).toMatchObject({
        state: "complete",
        prepared: 1,
      }),
    );
    expect(one.hashed).toEqual(["in-one"]);
    /** The other Library's warmer hasn't started. */
    expect(two.hashed).toEqual([]);
    expect(two.warmer.snapshot()).toMatchObject({
      state: "idle",
      prepared: 0,
      discovering: false,
    });
    two.warmer.start();
    await vi.waitFor(() =>
      expect(two.warmer.snapshot()).toMatchObject({ state: "complete" }),
    );
    expect(two.hashed).toEqual(["in-two"]);
    expect(one.hashed).toEqual(["in-one"]);
  });

  it("prepares a Save again when asked, before it has started", async () => {
    const one = open();
    addImage(one, "in-one");
    expect(await one.warmer.retry(["in-one", "no-such-save"])).toBe(1);
    await vi.waitFor(() => expect(one.hashed).toEqual(["in-one"]));
  });

  it("waits while the computer is busy", async () => {
    const one = open();
    addImage(one, "in-one");
    pause = "battery";
    one.warmer.start();
    await vi.waitFor(() =>
      expect(one.warmer.snapshot()).toMatchObject({
        state: "paused-system",
        pauseReason: "battery",
      }),
    );
    expect(one.hashed).toEqual([]);
  });

  it("starts nothing more once stopped", async () => {
    vi.useFakeTimers();
    const one = open();
    addImage(one, "first");
    addImage(one, "second");
    addImage(one, "third");
    hold = Promise.withResolvers<void>();
    one.warmer.start();
    await vi.runAllTimersAsync();
    /** Two run at once; the third waits its turn. */
    expect(one.hashed).toHaveLength(2);
    one.warmer.stop();
    hold.resolve();
    await vi.runAllTimersAsync();
    expect(one.hashed).toHaveLength(2);
    /** A retry would ask for the blurhash before it returns. */
    expect(await one.warmer.retry(["third"])).toBe(1);
    expect(one.hashed).toHaveLength(2);
    expect(one.warmer.snapshot().discovering).toBe(false);
  });
});
