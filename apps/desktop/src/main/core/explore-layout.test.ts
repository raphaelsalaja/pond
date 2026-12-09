import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { spiralCell } from "../../shared/explore-layout";
import { wrapSqlite } from "../database/client";
import { initializePondSchema } from "../db";
import { loadExploreLayout, syncExploreCells } from "./explore-layout";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const opened: Array<Database.Database> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

function library() {
  const raw = new Database(":memory:");
  opened.push(raw);
  initializePondSchema(raw, () => false);
  const insert = raw.prepare(
    "INSERT INTO saves (id, source, source_id, url, status, saved_at, width, height, blurhash) VALUES (?, 'local', ?, '', 'complete', ?, ?, ?, ?)",
  );
  let clock = 1000;
  return {
    raw,
    db: wrapSqlite(raw),
    add(
      ids: Array<string>,
      media: { width?: number; height?: number; blurhash?: string } = {},
    ) {
      raw.transaction(() => {
        for (const id of ids) {
          insert.run(
            id,
            id,
            clock++,
            media.width ?? null,
            media.height ?? null,
            media.blurhash ?? null,
          );
        }
      })();
    },
    trash(id: string) {
      raw.prepare("UPDATE saves SET deleted_at = 1 WHERE id = ?").run(id);
    },
    restore(id: string) {
      raw.prepare("UPDATE saves SET deleted_at = NULL WHERE id = ?").run(id);
    },
    folder(id: string, parentId: string | null, saveIds: Array<string>) {
      raw
        .prepare("INSERT INTO folders (id, parent_id, name) VALUES (?, ?, ?)")
        .run(id, parentId, id);
      for (const saveId of saveIds) {
        raw
          .prepare(
            "INSERT INTO save_folders (save_id, folder_id) VALUES (?, ?)",
          )
          .run(saveId, id);
      }
    },
    rows() {
      return raw.prepare("SELECT count(*) AS n FROM explore_cells").get();
    },
  };
}

const ids = (count: number, prefix = "save") =>
  Array.from(
    { length: count },
    (_, index) => `${prefix}-${String(index).padStart(5, "0")}`,
  );

const cellsOf = (layout: {
  ids: Array<string>;
  cols: Int32Array;
  rows: Int32Array;
}) =>
  new Map(
    layout.ids.map((id, index) => [
      id,
      `${layout.cols[index]},${layout.rows[index]}`,
    ]),
  );

describe.skipIf(!nativeAvailable())("Explore layout cache", () => {
  it("lays out the whole Library oldest first and reads the same map back", async () => {
    const lib = library();
    lib.add(ids(40));
    const first = await loadExploreLayout(lib.db);
    expect(first.scope).toBe("library");
    expect(first.ids).toEqual(ids(40));
    expect(
      first.ids.map((_, index) => ({
        col: first.cols[index],
        row: first.rows[index],
      })),
    ).toEqual(ids(40).map((_, index) => spiralCell(index)));
    expect(lib.rows()).toEqual({ n: 40 });
    const again = await loadExploreLayout(lib.db);
    expect(again).toEqual(first);
    expect(lib.rows()).toEqual({ n: 40 });
  });

  /** 5,000 cards reach the spiral's 35th ring, and the 250 arrivals finish it and start the 36th. */
  it("never moves any of 5,000 cards when Saves arrive", async () => {
    const lib = library();
    lib.add(ids(5000));
    const before = cellsOf(await loadExploreLayout(lib.db));
    lib.add(ids(250, "later"));
    const after = cellsOf(await loadExploreLayout(lib.db));
    for (const [id, cell] of before) expect(after.get(id)).toBe(cell);
    const taken = new Set(before.values());
    for (const id of ids(250, "later")) {
      expect(taken.has(after.get(id) ?? "")).toBe(false);
    }
    expect(new Set(after.values()).size).toBe(5250);
  });

  it("keeps a trashed Save's cell empty and gives it back on restore", async () => {
    const lib = library();
    lib.add(ids(12));
    const before = cellsOf(await loadExploreLayout(lib.db));
    lib.trash("save-00003");
    const trashed = await loadExploreLayout(lib.db);
    expect(trashed.ids).not.toContain("save-00003");
    lib.add(["newcomer"]);
    const withNewcomer = cellsOf(await loadExploreLayout(lib.db));
    expect(withNewcomer.get("newcomer")).not.toBe(before.get("save-00003"));
    lib.restore("save-00003");
    const restored = cellsOf(await loadExploreLayout(lib.db));
    expect(restored.get("save-00003")).toBe(before.get("save-00003"));
    for (const [id, cell] of before) expect(restored.get(id)).toBe(cell);
  });

  it("keeps one map per Folder, covering its subfolders, apart from the Library's", async () => {
    const lib = library();
    lib.add(ids(10));
    lib.folder("refs", null, ["save-00002", "save-00005"]);
    lib.folder("type", "refs", ["save-00007"]);
    lib.folder("other", null, ["save-00001"]);
    const library_ = await loadExploreLayout(lib.db);
    const folder = await loadExploreLayout(lib.db, "refs");
    expect(folder.scope).toBe("folder:refs");
    expect(folder.ids).toEqual(["save-00002", "save-00005", "save-00007"]);
    expect(cellsOf(folder)).toEqual(
      new Map([
        ["save-00002", "0,0"],
        ["save-00005", "1,0"],
        ["save-00007", "1,1"],
      ]),
    );
    expect(await loadExploreLayout(lib.db)).toEqual(library_);
  });

  it("sends each Save's media aspect and blurhash colour", async () => {
    const lib = library();
    lib.add(["wide"], {
      width: 1600,
      height: 900,
      blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
    });
    lib.add(["plain"]);
    const layout = await loadExploreLayout(lib.db);
    expect([...layout.aspects]).toEqual([Math.fround(1600 / 900), 0]);
    expect([...layout.colors]).toEqual([0x97_96_95, -1]);
  });

  it("places Saves that have no cell past every cell the scope has used", () => {
    const lib = library();
    expect(syncExploreCells(lib.raw, "library", ["a", "b"])).toEqual([
      spiralCell(0),
      spiralCell(1),
    ]);
    expect(syncExploreCells(lib.raw, "library", ["c", "a"])).toEqual([
      spiralCell(2),
      spiralCell(0),
    ]);
    expect(syncExploreCells(lib.raw, "folder:x", ["c"])).toEqual([
      spiralCell(0),
    ]);
  });
});
