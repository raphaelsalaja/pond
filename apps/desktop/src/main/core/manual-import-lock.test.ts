import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import { THUMBNAIL_KIND } from "@shared/save-file-names";
import Database from "better-sqlite3";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { withMutationScope } from "./executor";
import { importFiles } from "./import-files";
import {
  resumeLibraryTransfers,
  stopLibraryTransfers,
} from "./library-transfers";
import { createManualSave } from "./manual-import";
import { listTags } from "./tags";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const hasThumbnail = (save: Save) =>
  save.files.some((file) => file.kind === THUMBNAIL_KIND);

async function savesTitled(titles: ReadonlyArray<string>) {
  const rows = await (await getDb()).select().from(saves);
  return rows.filter((row) => titles.includes(row.title ?? ""));
}

describe.skipIf(!nativeSqliteAvailable())("importing pictures", () => {
  let dir = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-import-lock-"));
    invalidatePaths();
    resolvePaths(join(dir, "Import.pond"), dir);
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  async function picture(name: string): Promise<string> {
    const path = join(dir, `${name}.png`);
    await sharp({
      create: { width: 1200, height: 900, channels: 3, background: "#4b7bec" },
    })
      .png()
      .toFile(path);
    return path;
  }

  it("lets another edit in before the thumbnail is drawn", async () => {
    const importing = createManualSave({ filePaths: [await picture("sky")] });
    let stored: Save | undefined;
    while (stored?.status !== "complete") {
      [stored] = await withMutationScope(() => savesTitled(["sky"]));
    }
    expect(hasThumbnail(stored)).toBe(false);

    expect(await importing).toMatchObject({ ok: true, id: stored.id });
    const [done] = await savesTitled(["sky"]);
    expect(done && hasThumbnail(done)).toBe(true);
  });

  it("keeps a Library switch waiting until the thumbnail is saved", async () => {
    const importing = createManualSave({ filePaths: [await picture("sea")] });
    await stopLibraryTransfers();
    resumeLibraryTransfers();
    const [done] = await savesTitled(["sea"]);
    expect(done && hasThumbnail(done)).toBe(true);
    await importing;
  });

  it("gives every picture in a batch its thumbnail, its order and the one shared tag", async () => {
    const names = ["a", "b", "c", "d", "e", "f"];
    const paths = await Promise.all(names.map(picture));
    const result = await importFiles({ paths, tags: ["Batch"] });
    if (!result.ok) throw new Error(result.error);

    const rows = await savesTitled(names);
    expect(rows.every(hasThumbnail)).toBe(true);
    const byId = new Map(rows.map((row) => [row.id, row.title]));
    expect(result.ids.map((id) => byId.get(id))).toEqual(names);
    expect(
      rows
        .toSorted((a, b) => a.savedAt.getTime() - b.savedAt.getTime())
        .map((row) => row.title),
    ).toEqual(names);
    expect((await listTags()).map((tag) => tag.name)).toEqual(["Batch"]);
  });
});
