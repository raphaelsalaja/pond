import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { wrapSqlite } from "../database/client";
import { guestLibrary } from "../database/guest";
import { initializePondSchema } from "../db";
import { libraryPaths } from "../paths";
import { exportFilesName, exportSavesToDirectory } from "./export-saves";

function nativeSqliteAvailable(): boolean {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** SQLite's limit on separate values in one statement. */
const MAX_VARIABLES = 32_766;
const now = new Date(2026, 10, 22);
const Manifest = z.object({
  folders: z.array(z.object({ id: z.string() })),
  saves: z.array(z.object({ id: z.string(), folderIds: z.array(z.string()) })),
});

describe.skipIf(!nativeSqliteAvailable())("exporting a selection", () => {
  let root: string;
  let sqlite: Database.Database;
  let statements: Array<string>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "pond-selection-"));
    statements = [];
    sqlite = new Database(":memory:", {
      verbose: (statement) => statements.push(String(statement)),
    });
    initializePondSchema(sqlite, () => false);
  });
  afterEach(async () => {
    sqlite.close();
    await rm(root, { recursive: true, force: true });
  });

  function inLibrary<T>(run: () => Promise<T>): Promise<T> {
    return guestLibrary.run(
      {
        db: wrapSqlite(sqlite),
        paths: libraryPaths(join(root, "app"), join(root, "library"), "test"),
        library: { id: "test", name: "Test" },
      },
      run,
    );
  }

  function addSaves(count: number, files = "[]"): Array<string> {
    const insert = sqlite.prepare(
      "insert into saves (id, source, source_id, url, title, files, status) values (?, 'local', ?, 'pond:test', ?, ?, 'complete')",
    );
    const ids = Array.from({ length: count }, (_, i) =>
      String(i).padStart(6, "0"),
    );
    sqlite.transaction(() => {
      for (const id of ids) insert.run(id, id, `Save ${id}`, files);
    })();
    return ids;
  }

  it("names an export of more Saves than SQLite takes as separate values", async () => {
    const ids = addSaves(MAX_VARIABLES + 1);
    sqlite.exec(`
      insert into folders (id, name) values ('ponds', 'Ponds');
      insert into save_folders (save_id, folder_id) select id, 'ponds' from saves;
    `);
    await expect(inLibrary(() => exportFilesName(ids, {}, now))).resolves.toBe(
      "Ponds (Pond Export 2026-11-22)",
    );
  });

  it("reads only what the name needs", async () => {
    const ids = addSaves(3);
    statements = [];
    await inLibrary(() => exportFilesName(ids, {}, now));
    expect(statements.join("\n")).not.toMatch(/raw_json|embedding/);
  });

  it("keeps every Save's own folders and the folders above them", async () => {
    const ids = addSaves(3);
    for (const id of ids) {
      await mkdir(join(root, "library", "items", `${id}.info`), {
        recursive: true,
      });
    }
    sqlite.exec(`
      insert into folders (id, name, parent_id) values
        ('top', 'Top', null), ('inner', 'Inner', 'top'), ('other', 'Other', null), ('unused', 'Unused', null);
      insert into save_folders (save_id, folder_id) values
        ('000000', 'other'), ('000002', 'other'), ('000000', 'inner');
    `);
    const out = join(root, "out");
    await mkdir(out);
    const { manifest } = await inLibrary(() =>
      exportSavesToDirectory([...ids].reverse(), out),
    );
    const written = Manifest.parse(
      JSON.parse(await readFile(manifest, "utf8")),
    );
    expect(written.folders.map((folder) => folder.id).sort()).toEqual([
      "inner",
      "other",
      "top",
    ]);
    expect(written.saves.map((save) => [save.id, save.folderIds])).toEqual([
      ["000000", ["inner", "other"]],
      ["000001", []],
      ["000002", ["other"]],
    ]);
  });

  it("leaves out locked Notes and refuses a Save that is gone", async () => {
    addSaves(1, '[{"kind":"locked_note","path":"note.locked.json","size":1}]');
    await expect(
      inLibrary(() => exportFilesName(["000000"], {}, now)),
    ).rejects.toThrow("Locked Notes can't be exported");
    await expect(
      inLibrary(() => exportFilesName(["000000", "gone"], {}, now)),
    ).rejects.toThrow("no longer exists");
    await expect(inLibrary(() => exportFilesName([], {}, now))).rejects.toThrow(
      "Select Saves to export.",
    );
  });
});
