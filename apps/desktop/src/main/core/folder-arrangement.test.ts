import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeepPartial } from "@pond/schema/db";
import { EMPTY_QUERY } from "@pond/schema/filters";
import { mergeJson } from "@pond/sync";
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
} from "vitest";
import { z } from "zod";
import type { ArrangeTarget } from "../../shared/arrange-target";
import { customOrder } from "../../shared/custom-order";
import { closeDb, getDb, getGlobalDb } from "../db";
import { writeBundleJson } from "../lib/library-config";
import { writeLibraryPointer } from "../lib/library-pointer";
import { invalidatePaths, resolvePaths } from "../paths";
import { queryActiveLibraryPage } from "./active-library-query";
import { arrangeFolderSaves } from "./folder-arrangement";
import {
  resumeLibraryTransfers,
  stopLibraryTransfers,
} from "./library-transfers";
import { getPrefs, invalidatePrefs, setPrefs } from "./prefs";
import {
  mergePondSlice,
  readBundlePondPrefs,
  writeBundlePondPrefs,
} from "./prefs-scope";
import type { PondPrefs } from "./prefs-scope";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

type FolderView = DeepPartial<PondPrefs["folderViews"][string]>;

async function add(id: string, folderId: string, at: number) {
  const { $raw } = await getDb();
  $raw
    .prepare(
      "insert into saves (id, source, source_id, url, title, saved_at, created_at, status, media_type) values (?, 'local', ?, 'pond:test', ?, ?, ?, 'complete', 'text')",
    )
    .run(id, id, id, 1_700_000_000_000 + at, 1_700_000_000_000 + at);
  $raw
    .prepare("insert into save_folders (save_id, folder_id) values (?, ?)")
    .run(id, folderId);
}

/** What the Folder lists in Custom Order, a page at a time as the grid asks for it. */
async function shown(folderIds = ["folder", "sub"]) {
  const ids: Array<string> = [];
  let cursor: Awaited<ReturnType<typeof queryActiveLibraryPage>>["nextCursor"] =
    null;
  do {
    const page = await queryActiveLibraryPage({
      query: EMPTY_QUERY,
      sortKey: "manual",
      sortDir: "desc",
      orderFolderId: "folder",
      scope: { folderIds },
      limit: 2,
      ...(cursor && { cursor }),
    });
    ids.push(...page.ids);
    cursor = page.nextCursor;
  } while (cursor);
  return ids.join(" ");
}

const view = (folder: FolderView) =>
  setPrefs({ folderViews: { folder: { sortKey: "manual", ...folder } } });

const order = async () =>
  customOrder((await getPrefs()).folderViews.folder).join(" ");

/** The Library's preferences as Library Sync sees them in `settings.json`. */
const settings = () => z.json().parse(readBundlePondPrefs());

/** Puts back what `settings.json` held, as a Mac that hasn't heard of a change would have it. */
function restore(value: z.infer<ReturnType<typeof z.json>>) {
  writeBundleJson(resolvePaths().settingsFile, value);
  invalidatePrefs();
}

const move = (saveIds: Array<string>, target: ArrangeTarget) =>
  arrangeFolderSaves({ folderId: "folder", saveIds, target });

describe.skipIf(!nativeSqliteAvailable())("arranging a Folder", () => {
  let dir = "";
  let library = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-folder-arrangement-"));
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
    (await getDb()).$raw.exec(
      "insert into folders (id, name, parent_id) values ('folder', 'Folder', null), ('sub', 'Sub', 'folder'), ('other', 'Other', null)",
    );
    await add("a", "folder", 1);
    await add("b", "folder", 2);
    await add("c", "sub", 3);
    await add("d", "folder", 4);
    await add("elsewhere", "other", 5);
  });

  afterEach(async () => {
    /** Windows can't delete an open file. */
    await stopLibraryTransfers();
    closeDb();
    resumeLibraryTransfers();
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

  it("gives the whole Folder an order, subfolders included, and keeps it after a restart", async () => {
    expect(await move(["d"], { id: "b", place: "before" })).toEqual({
      ok: true,
    });
    expect(await shown()).toBe("a d b c");

    /** Drops what is in memory, so this reads `settings.json` as a fresh start does. */
    invalidatePrefs();
    expect(await shown()).toBe("a d b c");
  });

  it("puts Saves added since at the end, newest last", async () => {
    await view({ manualOrder: ["d", "c", "b", "a"] });
    await add("f", "folder", 7);
    await add("e", "folder", 6);

    expect(await shown()).toBe("d c b a e f");
    await move(["f"], "start");
    expect(await order()).toBe("f d c b a");
    expect(await shown()).toBe("f d c b a e");

    await move(["a"], "end");
    expect(await order()).toBe("f d c b e a");
  });

  it("leaves pinned Saves out of a move and shows them first", async () => {
    await view({ manualOrder: ["a", "b", "c", "d"], pinnedIds: ["b"] });

    await move(["a", "b"], "end");

    expect(await order()).toBe("b c d a");
    expect(await shown()).toBe("b c d a");
  });

  it("steps past a Save the Folder shows, not a pinned one", async () => {
    await view({ manualOrder: ["a", "b", "c", "d"], pinnedIds: ["b"] });

    await move(["c"], "earlier");

    expect(await shown()).toBe("b c a d");
  });

  it("orders only this Folder's own Saves when subfolder contents are off", async () => {
    await view({ includeSubfolders: false });

    await move(["a"], "end");

    expect(await order()).toBe("b d a");
  });

  it("keeps the place of a Save that is in the Trash", async () => {
    await view({ manualOrder: ["a", "b", "c", "d"] });
    (await getDb()).$raw.exec("update saves set deleted_at = 1 where id = 'b'");

    await move(["d"], { id: "a", place: "after" });

    expect(await order()).toBe("a d b c");
  });

  it("builds on the order another Mac just wrote", async () => {
    await view({ manualOrder: ["a", "b", "c", "d"] });
    writeBundlePondPrefs(
      mergePondSlice(readBundlePondPrefs() ?? {}, {
        folderViews: { folder: { manualOrder: ["d", "c", "b", "a"] } },
      }),
    );

    await move(["a"], "start");

    expect(await order()).toBe("a d c b");
  });

  it("keeps the order of a Folder arranged before Saves had keys", async () => {
    await view({ manualOrder: ["c", "b", "elsewhere", "d", "a"] });
    (await getDb()).$raw.exec("update saves set deleted_at = 1 where id = 'b'");
    expect(await shown()).toBe("c d a");

    await move(["a"], { id: "d", place: "before" });
    await move(["a"], { id: "d", place: "after" });

    const stored = (await getPrefs()).folderViews.folder;
    expect(stored?.manualOrder).toEqual(["c", "b", "elsewhere", "d", "a"]);
    expect(Object.keys(stored?.positions ?? {})).toEqual(["a"]);
    expect(await order()).toBe("c b elsewhere d a");
    expect(await shown()).toBe("c d a");
  });

  it("writes keys only for the Saves that moved", async () => {
    await view({ manualOrder: ["a", "b", "c", "d"] });
    await move(["a"], "end");
    const before = (await getPrefs()).folderViews.folder?.positions ?? {};

    await move(["b", "c"], { id: "a", place: "after" });

    const after = (await getPrefs()).folderViews.folder?.positions ?? {};
    expect(await order()).toBe("d a b c");
    expect(Object.keys(after).filter((id) => after[id] !== before[id])).toEqual(
      ["b", "c"],
    );
  });

  it.each([
    ["before Saves had keys", { manualOrder: ["a", "b", "c", "d"] }],
    ["with keys", { positions: { a: "1", b: "2", c: "3", d: "4" } }],
  ])("keeps the moves two Macs made at the same time, %s", async (_, start) => {
    await view(start);
    const base = settings();
    await move(["d"], "start");
    const first = settings();
    restore(base);
    await move(["b"], "end");
    const second = settings();

    for (const merged of [
      mergeJson(base, first, second, false),
      mergeJson(base, second, first, false),
    ]) {
      restore(merged);
      expect(await shown()).toBe("d a c b");
    }
  });

  it("keeps two Saves another Mac gave the same key apart, and moves between them", async () => {
    await view({ positions: { a: "1", c: "V", b: "V", d: "z" } });
    expect(await shown()).toBe("a b c d");

    await move(["d"], { id: "c", place: "before" });

    expect(await shown()).toBe("a b d c");
    const positions = (await getPrefs()).folderViews.folder?.positions ?? {};
    expect(new Set(Object.values(positions)).size).toBe(4);
  });

  it("changes nothing when the target left the Folder or the Folder is gone", async () => {
    await view({ manualOrder: ["a", "b", "c", "d"] });

    expect(
      await move(["a"], { id: "elsewhere", place: "after" }),
    ).toMatchObject({ ok: false });
    expect(
      await arrangeFolderSaves({
        folderId: "gone",
        saveIds: ["a"],
        target: "end",
      }),
    ).toMatchObject({ ok: false });
    expect(await order()).toBe("a b c d");
  });
});
