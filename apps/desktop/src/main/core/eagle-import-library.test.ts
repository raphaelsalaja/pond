import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import { THUMBNAIL_KIND } from "@shared/save-file-names";
import Database from "better-sqlite3";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { importEagleLibrary } from "./eagle-import";
import { folderIdsForSave, listFolders } from "./folders";
import { listGroups } from "./tag-groups";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** The part of an item's `metadata.json` these items use. */
interface EagleItem {
  id?: string;
  name: string;
  ext?: string;
  url?: string;
  tags?: Array<string>;
  folders?: Array<string>;
  isDeleted?: boolean;
}

async function tagNamesByGroup() {
  return (await listGroups()).map(({ name, tagNames }) => ({ name, tagNames }));
}

const PICTURES = 6;
const REEL_URL = "https://www.instagram.com/reel/abc/";

describe.skipIf(!nativeSqliteAvailable())("importing an Eagle library", () => {
  let dir = "";
  let library = "";

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "pond-eagle-library-"));
    invalidatePaths();
    resolvePaths(join(dir, "Eagle Test.pond"), dir);
    library = join(dir, "Mine.library");
    const item = (id: string, metadata: EagleItem) => {
      const folder = join(library, "images", `${id}.info`);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "metadata.json"), JSON.stringify(metadata));
      return folder;
    };
    const picture = await sharp({
      create: { width: 800, height: 600, channels: 3, background: "#4b7bec" },
    })
      .png()
      .toBuffer();
    for (let index = 0; index < PICTURES; index++) {
      const id = `ITEM${index}`;
      const folder = item(id, {
        id,
        name: `Picture ${index}`,
        ext: "png",
        url: index === 0 ? REEL_URL : "",
        tags: ["Shared"],
        folders: ["POSTERS"],
      });
      writeFileSync(join(folder, `Picture ${index}.png`), picture);
    }
    item("GONE", { id: "GONE", name: "Gone", ext: "png", isDeleted: true });
    item("BROKEN", { name: "No ID" });
    writeFileSync(
      join(library, "metadata.json"),
      JSON.stringify({
        folders: [{ id: "POSTERS", name: "Posters", children: [] }],
        tagsGroups: [
          { id: "MOOD", name: "Mood", tags: ["Calm", "Bright"] },
          { id: "LIGHT", name: "Light", tags: ["bright", "Dark"] },
        ],
      }),
    );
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

  it("counts and files every item, then skips them all the second time", async () => {
    const processed: Array<number> = [];
    const first = await importEagleLibrary(library, {
      onProgress: (step) => processed.push(step.processed),
    });
    expect(first).toMatchObject({
      ok: true,
      imported: PICTURES,
      skipped: 1,
      deletedSkipped: 1,
      failed: 1,
    });
    expect(processed).toEqual(
      Array.from({ length: PICTURES + 3 }, (_, index) => index),
    );

    const posters = (await listFolders()).find(
      (folder) => folder.name === "Posters",
    );
    const rows = await (await getDb()).select().from(saves);
    expect(rows).toHaveLength(PICTURES);
    expect(
      rows
        .map((row) => row.url)
        .filter((url) => !url.startsWith("pond:local/")),
    ).toEqual([REEL_URL]);
    for (const row of rows) {
      expect(row.files.some((file) => file.kind === THUMBNAIL_KIND)).toBe(true);
      expect(await folderIdsForSave(row.id)).toEqual([posters?.id]);
    }

    const eagleGroups = [
      { name: "Mood", tagNames: ["Calm", "Bright"] },
      { name: "Light", tagNames: ["Bright", "Dark"] },
    ];
    expect(await tagNamesByGroup()).toEqual(eagleGroups);

    expect(await importEagleLibrary(library)).toMatchObject({
      ok: true,
      imported: 0,
      skipped: PICTURES + 1,
    });
    expect(await (await getDb()).select().from(saves)).toHaveLength(PICTURES);
    expect(await tagNamesByGroup()).toEqual(eagleGroups);
  });
});
