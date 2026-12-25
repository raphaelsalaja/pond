import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../database/client";
import { guestLibrary } from "../database/guest";
import { initializePondSchema } from "../db";
import { libraryPaths } from "../paths";
import { moveFolder, moveFoldersBatch, setFolderRules } from "./folders";
import { clearUndoHistory, undo } from "./undo";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** Top level: work, play, extra. `inner` is in `work`, and `target` in `extra` holds nothing. */
const FOLDERS = [
  ["work", null, 0],
  ["play", null, 1],
  ["extra", null, 2],
  ["inner", "work", 0],
  ["target", "extra", 0],
] as const;

const SAVES = {
  "in-extra": ["extra"],
  "in-inner": ["inner"],
  "in-play": ["play"],
  "in-two": ["play", "inner"],
  "in-work": ["work"],
  trashed: ["inner"],
};

const appData = mkdtempSync(join(tmpdir(), "pond-folder-move-"));
afterEach(clearUndoHistory);
afterAll(() => {
  try {
    rmSync(appData, { recursive: true, force: true });
  } catch (error) {
    /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
    if (process.platform !== "win32") throw error;
  }
});

/** Runs a test on a Library in memory that lists every statement it runs. */
async function withLibrary(
  test: (library: {
    statements: Array<string>;
    add: (saveId: string, folderIds: Array<string>) => void;
    folders: () => Array<string>;
    tags: () => Record<string, string>;
    memberships: () => Array<string>;
    actions: () => Array<string>;
  }) => Promise<void>,
) {
  const root = mkdtempSync(join(appData, "library-"));
  const statements: Array<string> = [];
  const raw = new Database(":memory:", {
    verbose: (statement) => statements.push(String(statement)),
  });
  initializePondSchema(raw, () => false);
  const folder = raw.prepare(
    "insert into folders (id, name, parent_id, sort_order) values (?, ?, ?, ?)",
  );
  for (const [id, parentId, order] of FOLDERS) {
    folder.run(id, id, parentId, order);
  }
  const save = raw.prepare(
    "insert into saves (id, source, source_id, url, status, deleted_at) values (?, 'local', ?, '', 'ingesting', ?)",
  );
  const member = raw.prepare(
    "insert into save_folders (save_id, folder_id) values (?, ?)",
  );
  function add(id: string, folderIds: Array<string>) {
    save.run(id, id, id === "trashed" ? 1 : null);
    for (const folderId of folderIds) member.run(id, folderId);
  }
  for (const [id, folderIds] of Object.entries(SAVES)) add(id, folderIds);
  const list = (query: string) => raw.prepare<[], string>(query).pluck().all();
  await guestLibrary.run(
    {
      paths: libraryPaths(appData, root, "folder-move"),
      db: wrapSqlite(raw),
      library: { id: "folder-move", name: "Folder Move" },
    },
    async () => {
      try {
        await test({
          statements,
          add,
          folders: () =>
            list(
              "select coalesce(parent_id, '') || '/' || id from folders order by coalesce(parent_id, ''), sort_order",
            ),
          tags: () =>
            Object.fromEntries(
              list("select id from saves where tags != '[]' order by id").map(
                (id) => [
                  id,
                  list(
                    `select value from saves, json_each(saves.tags) where saves.id = '${id}'`,
                  ).join(" "),
                ],
              ),
            ),
          memberships: () =>
            list(
              "select save_id || ':' || folder_id from save_folders order by 1",
            ),
          actions: () =>
            list(
              "select model_name || ':' || action || ':' || case model_name when 'tag' then '' else model_id end from sync_actions order by 1",
            ),
        });
      } finally {
        raw.close();
      }
    },
  );
}

const readsSaves = (statement: string) =>
  /^select .*"(saves|save_folders)"/i.test(statement);

describe.skipIf(!nativeAvailable())(
  "moving Folders with automatic tags",
  () => {
    it("adds no tags when only the order changes", () =>
      withLibrary(async (library) => {
        await setFolderRules({
          id: "work",
          tags: ["Job"],
          applyExisting: false,
        });
        library.statements.length = 0;

        await moveFolder({ id: "extra", parentId: null, beforeId: "work" });

        expect(library.folders().slice(0, 3)).toEqual([
          "/extra",
          "/work",
          "/play",
        ]);
        expect(library.tags()).toEqual({});
        expect(library.actions()).toEqual([
          "folder:U:extra",
          "folder:U:play",
          "folder:U:work",
        ]);
        expect(library.statements.filter(readsSaves)).toEqual([]);
      }));

    it("adds no tags to the Folders a move makes room between", () =>
      withLibrary(async (library) => {
        await setFolderRules({
          id: "work",
          tags: ["Job"],
          applyExisting: false,
        });

        await moveFolder({ id: "target", parentId: null, beforeId: "work" });

        expect(library.folders()).toEqual([
          "/target",
          "/work",
          "/play",
          "/extra",
          "work/inner",
        ]);
        expect(library.tags()).toEqual({});
      }));

    it("reads no Saves for a new parent while no Folder has automatic tags", () =>
      withLibrary(async (library) => {
        library.statements.length = 0;

        await moveFolder({ id: "work", parentId: "extra" });

        expect(library.statements.filter(readsSaves)).toEqual([]);
      }));

    it("reads the Saves of a moved Folder together", () =>
      withLibrary(async (library) => {
        await setFolderRules({ id: "extra", tags: ["Spare"] });
        const reads = async (parentId: string | null) => {
          library.statements.length = 0;
          await moveFolder({ id: "play", parentId });
          return library.statements.filter(
            (statement) =>
              readsSaves(statement) && statement.includes("save_folders"),
          ).length;
        };
        const few = await reads("extra");
        for (let at = 0; at < 30; at++) library.add(`more-${at}`, ["play"]);

        expect(await reads(null)).toBe(few);
      }));

    it("gives Saves the tags of a new parent, their own Folders and every other Folder they're in", () =>
      withLibrary(async (library) => {
        await setFolderRules({ id: "extra", tags: ["Spare"] });
        await setFolderRules({ id: "inner", tags: ["Job"] });
        await setFolderRules({ id: "play", tags: ["Fun"] });
        const folders = library.folders();
        const memberships = library.memberships();

        const moved = await moveFolder({ id: "work", parentId: "extra" });

        expect(moved.undoId).not.toBeNull();
        expect(library.folders()).toEqual([
          "/play",
          "/extra",
          "extra/target",
          "extra/work",
          "work/inner",
        ]);
        expect(library.tags()).toEqual({
          "in-inner": "Job Spare",
          "in-two": "Job Spare Fun",
          "in-work": "Spare",
        });
        expect(library.memberships()).toEqual(memberships);
        expect(library.actions()).toEqual([
          "folder:U:work",
          "save:U:in-inner",
          "save:U:in-two",
          "save:U:in-work",
          "tag:I:",
          "tag:I:",
          "tag:I:",
        ]);

        expect(await undo()).toBe(true);
        expect(library.folders()).toEqual(folders);
        expect(library.tags()).toEqual({});
        expect(library.memberships()).toEqual(memberships);
        expect(await undo()).toBe(false);
      }));

    it("still applies a Folder's own tags when it moves out to the top level", () =>
      withLibrary(async (library) => {
        await setFolderRules({ id: "work", tags: ["Desk"] });
        await setFolderRules({ id: "inner", tags: ["Job"] });

        await moveFolder({ id: "inner", parentId: null, beforeId: "play" });

        expect(library.folders().slice(0, 4)).toEqual([
          "/work",
          "/inner",
          "/play",
          "/extra",
        ]);
        expect(library.tags()).toEqual({ "in-inner": "Job", "in-two": "Job" });
      }));

    it("moves several Folders as one Undo step", () =>
      withLibrary(async (library) => {
        await setFolderRules({ id: "extra", tags: ["Spare"] });
        const folders = library.folders();

        await moveFoldersBatch({
          ids: ["work", "inner", "play"],
          parentId: "extra",
          beforeId: "target",
        });

        expect(library.folders()).toEqual([
          "/extra",
          "extra/work",
          "extra/play",
          "extra/target",
          "work/inner",
        ]);
        expect(library.tags()).toEqual({
          "in-inner": "Spare",
          "in-play": "Spare",
          "in-two": "Spare",
          "in-work": "Spare",
        });

        expect(await undo()).toBe(true);
        expect(library.folders()).toEqual(folders);
        expect(library.tags()).toEqual({});
      }));

    it("writes nothing when a Folder lands where it was, and only the Folder when it's empty", () =>
      withLibrary(async (library) => {
        await setFolderRules({ id: "work", tags: ["Desk"] });

        expect(
          await moveFolder({ id: "play", parentId: null, beforeId: "extra" }),
        ).toEqual({ ok: true, undoId: null });
        expect(library.actions()).toEqual([]);

        await moveFolder({ id: "target", parentId: "work" });
        expect(library.actions()).toEqual(["folder:U:target"]);
      }));
  },
);
