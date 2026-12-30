import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { startArticleBackfill } from "./article-backfill";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const databases: Array<Database.Database> = [];

afterEach(() => {
  for (const sqlite of databases.splice(0)) sqlite.close();
});

/** A Library's index with these Substack posts, none of which has its article yet. */
function libraryWith(ids: Array<string>) {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  initializePondSchema(sqlite, () => false);
  const db = wrapSqlite(sqlite);
  for (const id of ids) {
    db.insert(saves)
      .values({
        id,
        source: "substack",
        sourceId: id,
        url: `https://writer.substack.com/p/${id}`,
        status: "complete",
      })
      .run();
  }
  return { sqlite, db };
}

describe.skipIf(!nativeSqliteAvailable())("startArticleBackfill", () => {
  it("harvests every post that has no article", async () => {
    const library = libraryWith(["a", "b"]);
    const harvested: Array<string> = [];

    const result = await startArticleBackfill({
      getDb: async () => library.db,
      harvest: async (id) => {
        harvested.push(id);
      },
    });

    expect(result).toEqual({ ok: true, harvested: 2 });
    expect(harvested.toSorted()).toEqual(["a", "b"]);
  });

  it("stops once its Library has closed, and harvests no more posts", async () => {
    const library = libraryWith(["a", "b"]);
    const harvested: Array<string> = [];

    const result = await startArticleBackfill({
      getDb: async () => library.db,
      harvest: async (id) => {
        harvested.push(id);
        /** The user opens another Library while the first post is harvested. */
        library.sqlite.close();
      },
    });

    expect(result).toEqual({ ok: true, harvested: 0 });
    expect(harvested).toHaveLength(1);
  });
});
