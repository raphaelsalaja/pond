import { ApiSaveSchema } from "@pond/schema/api";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { eventTables, libraryTables } from "../database/tables";
import { initializePondSchema } from "../db";
import type { ApiRuntime } from "./api-runtime";
import { savesRoutes } from "./saves";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const ListSchema = z.object({ data: z.array(ApiSaveSchema) });
const PlanSchema = z.array(z.object({ detail: z.string() }));

describe.skipIf(!nativeSqliteAvailable())("listing Saves", () => {
  let sqlite: Database.Database;
  let runtime: ApiRuntime;
  let queries: Array<{ text: string; params: Array<unknown> }>;

  beforeEach(() => {
    sqlite = new Database(":memory:");
    initializePondSchema(sqlite, () => false);
    queries = [];
    const db = drizzle(sqlite, {
      schema: { ...libraryTables, ...eventTables },
      logger: {
        logQuery: (text, params) => queries.push({ text, params }),
      },
    });
    runtime = {
      getDb: async () => Object.assign(db, { $raw: sqlite }),
      libraryId: () => "lib-1",
      bulkEdit: async () => ({ changed: 0 }),
      assignFolders: async () => {},
      renameSave: async () => ({ changed: 0 }),
    };
  });

  afterEach(() => sqlite.close());

  /** Every four Saves share a saved time, and `trashed` picks the ones in the Trash. */
  function seed(count: number, trashed: (index: number) => boolean) {
    const insert = sqlite.prepare(
      `INSERT INTO saves (id, source, source_id, url, title, tags, status, saved_at, deleted_at)
      VALUES (@id, @source, @id, @url, @id, '[]', 'complete', @savedAt, @deletedAt)`,
    );
    for (let index = 0; index < count; index++) {
      const id = `save-${(index * 7919) % count}`;
      insert.run({
        id,
        source: index % 3 ? "twitter" : "youtube",
        url: `https://example.com/${id}`,
        savedAt: 1_700_000_000_000 + Math.floor(index / 4) * 1000,
        deletedAt: trashed(index) ? 1_700_000_000_000 : null,
      });
    }
  }

  async function list(query: string) {
    const response = await savesRoutes(runtime).request(`/get?${query}`);
    return ListSchema.parse(await response.json()).data;
  }

  /** The plan of the statement `/get` really ran, not a copy of it. */
  async function listPlan(query: string) {
    queries = [];
    await list(query);
    const page = queries.find(({ text }) => text.includes("order by"));
    if (!page) throw new Error("Expected a listing query");
    return PlanSchema.parse(
      sqlite.prepare(`EXPLAIN QUERY PLAN ${page.text}`).all(...page.params),
    )
      .map(({ detail }) => detail)
      .join("\n");
  }

  it("reads a page in saved order without sorting the Library", async () => {
    seed(200, (index) => index % 10 === 0);
    for (const query of ["limit=60", "limit=60&offset=60"]) {
      const plan = await listPlan(query);
      expect(plan).toContain("saves_saved_at_id_idx");
      expect(plan).not.toContain("TEMP B-TREE");
    }
  });

  it("finds the few live Saves by index when most are in the Trash", async () => {
    seed(200, (index) => index >= 5);
    expect(await listPlan("limit=60")).toContain("saves_deleted_idx");
    expect(await list("limit=60")).toHaveLength(5);
  });

  it("keeps the index of a source or id lookup", async () => {
    seed(200, () => false);
    expect(await listPlan("source=youtube")).toContain(
      "saves_live_account_idx (deleted_at=? AND source=?)",
    );
    expect(await listPlan("ids=save-1,save-2")).toContain("(id=?)");
  });

  it.each([
    ["mostly live", (index: number) => index % 5 === 0],
    ["mostly trashed", (index: number) => index % 5 !== 0],
    ["all live", () => false],
    ["all trashed", () => true],
  ])("pages through every live Save once, %s", async (_name, trashed) => {
    seed(203, trashed);
    const expected = (await list("limit=1000&includeDeleted=true")).filter(
      (save) => save.deletedAt === null,
    );
    const paged = [];
    for (let offset = 0; offset < 240; offset += 30) {
      paged.push(...(await list(`limit=30&offset=${offset}`)));
    }
    expect(paged).toEqual(expected);
  });
});
