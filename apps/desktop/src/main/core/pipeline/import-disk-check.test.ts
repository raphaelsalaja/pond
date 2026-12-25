import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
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
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { importBookmarkFile } from "../bookmarks";
import { importDataExport } from "../data-export";
import { importMymindExport } from "../mymind-import";
import { invalidatePrefs } from "../prefs";
import { DISK_CHECK_MS, enqueue, linkImporter } from "./enqueue";

const checks = vi.spyOn(await import("../scan"), "indexUnseenItemsInLibrary");

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const LINKS = 20;
const numbers = Array.from({ length: LINKS }, (_, index) => index);

/** A Save another computer sharing the Library wrote, which this index hasn't seen. */
function writeFromAnotherComputer(id: string, postId: string): string {
  const url = `https://x.com/alice/status/${postId}`;
  const directory = join(resolvePaths().savesDir, `${id}.info`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "info.json"),
    JSON.stringify({
      schema: 3,
      id,
      source: "twitter",
      sourceId: postId,
      url,
      title: "A post",
      tags: [],
      folderIds: [],
      files: [],
      savedAt: "2026-11-01T00:00:00Z",
      createdAt: "2026-11-01T00:00:00Z",
    }),
  );
  return url;
}

describe.skipIf(!nativeSqliteAvailable())("checking the disk for links", () => {
  let dir = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-import-check-"));
    app.setPath("userData", dir);
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(join(dir, "Import Check.pond"), dir);
  });

  beforeEach(() => {
    checks.mockClear();
    /** The clock stands still, so a slow machine can't add a check. */
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(() => {
    checks.mockRestore();
    closeDb();
    invalidatePaths();
    invalidatePrefs();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("checks once for a bookmarks file", async () => {
    const file = {
      folders: [],
      bookmarks: numbers.map((index) => ({
        url: `https://example.com/bookmark/${index}`,
        addedAt: null,
        folderIds: [],
      })),
    };

    expect(await importBookmarkFile(file)).toEqual({
      ok: true,
      imported: LINKS,
      skipped: 0,
    });
    expect(checks).toHaveBeenCalledTimes(1);
  });

  it("checks once for a data export", async () => {
    const directory = join(dir, "x-export");
    mkdirSync(join(directory, "data"), { recursive: true });
    const likes = numbers.map((index) => ({
      like: { tweetId: `${9_050_000 + index}` },
    }));
    writeFileSync(
      join(directory, "data", "like.js"),
      `window.YTD.like.part0 = ${JSON.stringify(likes)}`,
    );

    expect(await importDataExport(directory)).toMatchObject({
      ok: true,
      imported: LINKS,
    });
    expect(checks).toHaveBeenCalledTimes(1);
  });

  it("checks once for a mymind export", async () => {
    const directory = join(dir, "mymind-export");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, "cards.csv"),
      [
        "id,type,title,url,content,note,tags,created",
        ...numbers.map(
          (index) =>
            `card-${index},WebPage,Card,https://example.com/card/${index},,,,`,
        ),
      ].join("\n"),
    );

    expect(await importMymindExport(directory)).toEqual({
      ok: true,
      imported: LINKS,
      skipped: 0,
    });
    expect(checks).toHaveBeenCalledTimes(1);
  });

  it("finds a post another computer saved during the import at the next check", async () => {
    const importLink = linkImporter("user:importBookmarks");
    await importLink("https://example.com/before");
    const url = writeFromAnotherComputer("from-elsewhere", "9060001");
    vi.setSystemTime(Date.now() + DISK_CHECK_MS);

    expect(await importLink(url)).toEqual({
      id: "from-elsewhere",
      created: false,
    });
    expect(checks).toHaveBeenCalledTimes(2);
  });

  it("checks for every link added on its own", async () => {
    await enqueue("https://example.com/alone", { trigger: "user:quickAdd" });
    const url = writeFromAnotherComputer("from-elsewhere-too", "9060002");

    expect(await enqueue(url, { trigger: "user:quickAdd" })).toMatchObject({
      id: "from-elsewhere-too",
      created: false,
    });
    expect(checks).toHaveBeenCalledTimes(2);
    const db = await getDb();
    expect(
      db.select().from(saves).where(eq(saves.sourceId, "9060002")).all(),
    ).toHaveLength(1);
  });
});
