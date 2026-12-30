import { setImmediate as nextTurn } from "node:timers/promises";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../../database/client";
import { migratePond } from "../../database/migrations";
import { startRefreshBackfill } from "./backfill";
import { GLOBAL_POOL_CAP } from "./harvest-window";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const opened: Array<Database.Database> = [];

/** A Library's index with this many Saves. */
function libraryWith(count: number) {
  const sqlite = new Database(":memory:");
  opened.push(sqlite);
  migratePond(sqlite);
  const insert = sqlite.prepare(
    "INSERT INTO saves (id, source, source_id, url, saved_at) VALUES (?, 'web', ?, '', ?)",
  );
  for (let index = 0; index < count; index += 1) {
    insert.run(`save-${index}`, `save-${index}`, index);
  }
  return { sqlite, db: wrapSqlite(sqlite) };
}

describe.skipIf(!nativeSqliteAvailable())("the refresh backfill", () => {
  afterEach(() => {
    for (const sqlite of opened.splice(0)) {
      if (sqlite.open) sqlite.close();
    }
  });

  it("refreshes every Save of the Library it started in", async () => {
    const library = libraryWith(GLOBAL_POOL_CAP + 3);
    const refreshed: Array<string> = [];
    const last = Promise.withResolvers<void>();

    const started = await startRefreshBackfill(
      {},
      {
        getDb: async () => library.db,
        refreshSave: async (id) => {
          refreshed.push(id);
          if (refreshed.length === GLOBAL_POOL_CAP + 3) last.resolve();
          return { ok: true, method: "metadata" };
        },
      },
    );
    await last.promise;
    await nextTurn();

    expect(started).toEqual({ ok: true, total: GLOBAL_POOL_CAP + 3 });
    expect(new Set(refreshed).size).toBe(GLOBAL_POOL_CAP + 3);
  });

  it("lets other work run between batches of a long backfill", async () => {
    const total = GLOBAL_POOL_CAP * 40;
    const library = libraryWith(total);
    let refreshed = 0;
    const last = Promise.withResolvers<void>();

    await startRefreshBackfill(
      {},
      {
        getDb: async () => library.db,
        /** Answers without waiting on anything, as queueing a Save again does. */
        refreshSave: async () => {
          refreshed += 1;
          if (refreshed === total) last.resolve();
          return { ok: true, method: "metadata" };
        },
      },
    );
    /** Anything else the app has to do, such as answering a window. */
    await nextTurn();
    const refreshedWhenOtherWorkRan = refreshed;
    await last.promise;

    expect(refreshedWhenOtherWorkRan).toBeLessThanOrEqual(GLOBAL_POOL_CAP * 2);
    expect(refreshed).toBe(total);
  });

  it("stops once its Library has closed, and refreshes no more Saves", async () => {
    const library = libraryWith(GLOBAL_POOL_CAP + 3);
    const refreshed: Array<string> = [];
    const firstBatch = Promise.withResolvers<void>();

    await startRefreshBackfill(
      {},
      {
        getDb: async () => library.db,
        refreshSave: async (id) => {
          refreshed.push(id);
          /** The user opens another Library while the first Saves refresh. */
          if (library.sqlite.open) library.sqlite.close();
          if (refreshed.length === GLOBAL_POOL_CAP) firstBatch.resolve();
          return { ok: true, method: "metadata" };
        },
      },
    );
    await firstBatch.promise;
    await nextTurn();

    expect(refreshed).toHaveLength(GLOBAL_POOL_CAP);
  });
});
