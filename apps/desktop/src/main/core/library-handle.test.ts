import { mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sandboxAppPaths } from "../app-paths";
import { closeDb, getDb } from "../db";
import type { Db } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { executeBatch, registerSyncActionListener } from "./executor";
import {
  editLibrary,
  forgetIdleSnapshots,
  libraryHandle,
  readLibrary,
} from "./library-handle";
import type { LibraryHandle } from "./library-handle";
import { holderFile, holdLibrary, readHolder } from "./library-holder";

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

function ids(db: Db): Array<string> {
  return db
    .select({ id: saves.id })
    .from(saves)
    .all()
    .map((row) => row.id)
    .toSorted();
}

describe.skipIf(!nativeAvailable())("a Library handle", () => {
  let root = "";
  let closed: LibraryHandle;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-handle-"));
    vi.stubEnv("POND_SANDBOX", root);
    const appData = sandboxAppPaths(root).userData;

    invalidatePaths();
    const first = resolvePaths(join(root, "Closed.pond"), appData);
    await executeBatch([create("closed-save")]);
    closeDb();
    closed = libraryHandle(
      appData,
      first.libraryRoot,
      first.libraryId,
      "Closed",
    );

    invalidatePaths();
    resolvePaths(join(root, "Open.pond"), appData);
    await executeBatch([create("open-save")]);
  });
  afterAll(() => {
    closeDb();
    invalidatePaths();
    vi.unstubAllEnvs();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("edits a Library no window has open, and leaves the open one alone", async () => {
    const edit = await editLibrary(closed, {}, async () => {
      expect(resolvePaths().libraryRoot).toBe(closed.paths.libraryRoot);
      expect(readHolder(holderFile(closed.paths))?.host).toBe("agent");
      /** Not awaited: the handle waits for queued writes before it closes the index. */
      void executeBatch([create("second-save")]);
      return ids(await getDb());
    });
    expect(edit).toEqual({ ok: true, value: ["closed-save"] });
    expect(readHolder(holderFile(closed.paths))).toBeNull();
    expect(ids(await getDb())).toEqual(["open-save"]);

    const read = await readLibrary(closed, (db) => ids(db));
    expect(read).toEqual({ ok: true, value: ["closed-save", "second-save"] });
  });

  it("names the host it edits for", async () => {
    await editLibrary(closed, { host: "server" }, async () => {
      expect(readHolder(holderFile(closed.paths))?.host).toBe("server");
    });
  });

  it("tells the editor of each change it makes, and not the open Library's listeners", async () => {
    const heard: Array<string> = [];
    const stop = registerSyncActionListener((action) => {
      heard.push(action.modelId);
    });
    const seen: Array<string> = [];
    try {
      const edit = await editLibrary(
        closed,
        {
          onSyncAction: (action) => {
            seen.push(`${action.action} ${action.modelId}`);
          },
        },
        () => executeBatch([create("heard-save")]),
      );
      expect(edit).toMatchObject({ ok: true });
    } finally {
      stop();
    }
    expect(seen).toEqual(["I heard-save"]);
    expect(heard).toEqual([]);
  });

  it("keeps an edit whose listener throws", async () => {
    const edit = await editLibrary(
      closed,
      {
        onSyncAction: () => {
          throw new Error("listener");
        },
      },
      () => executeBatch([create("kept-save")]),
    );
    expect(edit).toMatchObject({ ok: true });
    expect(await readLibrary(closed, (db) => ids(db))).toMatchObject({
      value: expect.arrayContaining(["kept-save"]),
    });
  });

  it("reports who holds the Library when another process is editing it", async () => {
    const hold = await holdLibrary(holderFile(closed.paths), "app");
    if (!hold.held) throw new Error("The Library was already held.");
    try {
      const run = vi.fn<() => Promise<void>>();
      const edit = await editLibrary(closed, {}, run);
      expect(edit).toMatchObject({
        ok: false,
        reason: "held",
        by: { host: "app" },
      });
      expect(run).not.toHaveBeenCalled();
      /** A read takes its own copy of the index, so it doesn't wait for the holder. */
      expect(await readLibrary(closed, (db) => ids(db))).toMatchObject({
        ok: true,
      });
    } finally {
      hold.release();
    }
  });

  it("reports that the Library was taken when the edit loses it", async () => {
    const edit = await editLibrary(closed, {}, async () => {
      /** Pond's window takes the Library: the holder file names another holder. */
      rmSync(holderFile(closed.paths));
      await executeBatch([create("lost-save")]);
    });
    expect(edit).toEqual({ ok: false, reason: "taken" });
    expect(await readLibrary(closed, (db) => ids(db))).toEqual({
      ok: true,
      value: ["closed-save", "heard-save", "kept-save", "second-save"],
    });
  });

  it("throws what the edit throws, and lets go of the Library", async () => {
    await expect(
      editLibrary(closed, {}, async () => {
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
    expect(readHolder(holderFile(closed.paths))).toBeNull();
  });

  it("drops a read copy nobody has used for ten minutes, and copies again on the next read", async () => {
    const copies = () =>
      readdirSync(closed.paths.cache)
        .filter((name) => name.startsWith(`mcp-index-${process.pid}-`))
        .flatMap((name) => readdirSync(join(closed.paths.cache, name)));
    expect(await readLibrary(closed, (db) => ids(db))).toMatchObject({
      ok: true,
    });
    expect(copies()).toHaveLength(1);
    forgetIdleSnapshots(Date.now() + 9 * 60_000);
    expect(copies()).toHaveLength(1);
    forgetIdleSnapshots(Date.now() + 10 * 60_000);
    expect(copies()).toHaveLength(0);
    expect(await readLibrary(closed, (db) => ids(db))).toMatchObject({
      ok: true,
    });
    expect(copies()).toHaveLength(1);
  });

  it("refuses to edit or read when the Library folder changed after the index", async () => {
    const later = new Date(Date.now() + 60_000);
    utimesSync(closed.paths.savesDir, later, later);
    const run = vi.fn<() => Promise<void>>();
    expect(await editLibrary(closed, {}, run)).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(await readLibrary(closed, run)).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(run).not.toHaveBeenCalled();
    expect(readHolder(holderFile(closed.paths))).toBeNull();
  });
});
