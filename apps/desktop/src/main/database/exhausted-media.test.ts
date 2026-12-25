import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { NewSave, Source } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { libraryHealthService } from "../core/library-health";
/** Library Health loads this on demand; loading it here keeps its import out of the test timeout. */
import "../core/pipeline/workers/fetch-blobs";
import { startMediaCoverBackfill } from "../core/refresh/media-cover-backfill";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const INDEX = "saves_media_exhausted_idx";
const LOST = "https://example.com/lost.png";

function save(
  id: string,
  source: Source,
  options: { exhausted?: boolean } & Partial<NewSave> = {},
): NewSave {
  const { exhausted = false, ...rest } = options;
  return {
    id,
    source,
    sourceId: id,
    url: `https://example.com/${id}`,
    status: "complete",
    files: [],
    rawJson: storedAsRawJson({
      capture: {
        media: [{ type: "image", url: LOST }],
        extras: exhausted
          ? {
              mediaFetchExhausted: {
                at: "2026-11-27T14:57:50.000Z",
                urls: [LOST],
              },
            }
          : {},
      },
    }),
    ...rest,
  };
}

async function insert(rows: Array<NewSave>): Promise<void> {
  const db = await getDb();
  db.insert(saves).values(rows).run();
}

async function breakRawJson(id: string): Promise<void> {
  const db = await getDb();
  db.$raw.prepare("UPDATE saves SET raw_json = '{broken' WHERE id = ?").run(id);
}

async function missingMedia(): Promise<Array<string>> {
  const overview = await libraryHealthService.overview();
  return overview.missingMedia.map((row) => row.saveId).toSorted();
}

async function repairedAtLaunch(): Promise<Array<string>> {
  const repaired: Array<string> = [];
  await startMediaCoverBackfill({
    getDb,
    async repair(id) {
      repaired.push(id);
    },
  });
  return repaired.toSorted();
}

/** The plan of each query on `raw_json` that `run` sends, taken from the SQL Drizzle prepares. */
async function rawJsonPlans(
  run: () => Promise<Array<string>>,
): Promise<Array<string>> {
  const { $raw: sqlite } = await getDb();
  const prepare = vi.spyOn(sqlite, "prepare");
  await run();
  const queries = prepare.mock.calls
    .map(([query]) => query)
    .filter((query) => query.includes("json_extract(raw_json"));
  prepare.mockRestore();
  return queries.map((query) =>
    sqlite
      .prepare(`EXPLAIN QUERY PLAN ${query}`)
      .all(...Array.from(query.matchAll(/\?/g), () => null))
      .map((row) => z.object({ detail: z.string() }).parse(row).detail)
      .join("\n"),
  );
}

describe.skipIf(!nativeSqliteAvailable())("exhausted media queries", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-exhausted-media-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  describe.each([
    { statistics: "no statistics", marked: 3, analyze: false },
    { statistics: "statistics", marked: 3, analyze: true },
    { statistics: "statistics and no match", marked: 0, analyze: true },
  ])("with $statistics", ({ marked, analyze }) => {
    beforeEach(async () => {
      await insert(
        Array.from({ length: 300 }, (_, at) =>
          save(`s${at}`, at % 10 === 0 ? "github" : "twitter", {
            exhausted: at < marked,
          }),
        ),
      );
      const db = await getDb();
      if (analyze) db.$raw.exec("ANALYZE");
    });

    it("answers Library Health from the index", async () => {
      const plans = await rawJsonPlans(missingMedia);
      expect(plans).toEqual([expect.stringContaining(INDEX)]);
    });

    it("finds marked Saves at launch from the index", async () => {
      const [cohort = ""] = await rawJsonPlans(repairedAtLaunch);
      expect(cohort).toContain(INDEX);
    });
  });

  it("returns only live, complete Saves whose media was given up on", async () => {
    await insert([
      save("marked", "twitter", { exhausted: true }),
      save("marked-github", "github", { exhausted: true }),
      save("marked-local", "local", { exhausted: true }),
      save("unmarked", "twitter"),
      save("unmarked-github", "github"),
      save("no-capture-github", "github", { rawJson: null }),
      save("trashed", "twitter", { exhausted: true, deletedAt: new Date() }),
      save("failed", "twitter", { exhausted: true, status: "failed" }),
    ]);

    expect(await missingMedia()).toEqual([
      "marked",
      "marked-github",
      "marked-local",
    ]);
    expect(await repairedAtLaunch()).toEqual([
      "marked",
      "marked-github",
      "unmarked-github",
    ]);
  });

  it("opens an older Library with malformed JSON and still finds the rest", async () => {
    await insert([
      save("marked", "twitter", { exhausted: true }),
      save("broken", "twitter"),
      save("broken-github", "github"),
    ]);
    const older = await getDb();
    older.$raw.exec(`DROP INDEX ${INDEX}`);
    await breakRawJson("broken");
    await breakRawJson("broken-github");
    closeDb();

    const db = await getDb();
    expect(
      db.$raw
        .prepare("SELECT name FROM sqlite_master WHERE name = ?")
        .all(INDEX),
    ).toEqual([{ name: INDEX }]);
    expect(await missingMedia()).toEqual(["marked"]);
    expect(await repairedAtLaunch()).toEqual(["marked"]);
  });

  it("follows the marker as a Capture is rewritten or breaks", async () => {
    await insert([save("a", "twitter")]);
    const db = await getDb();
    const write = (exhausted: boolean) =>
      db
        .update(saves)
        .set({ rawJson: save("a", "twitter", { exhausted }).rawJson })
        .run();

    write(true);
    expect(await missingMedia()).toEqual(["a"]);
    write(false);
    expect(await missingMedia()).toEqual([]);
    write(true);
    await breakRawJson("a");
    expect(await missingMedia()).toEqual([]);
  });
});
