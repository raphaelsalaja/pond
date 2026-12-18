import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb, getGlobalDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { downloadsQueries } from "./downloads";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())("download history", () => {
  let directory = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-download-history-"));
    app.setPath("userData", directory);
    app.setPath("downloads", directory);
    invalidatePaths();
    resolvePaths(join(directory, "History.pond"));
    const insert = (await getDb()).$raw.prepare(
      `INSERT INTO pipeline_events (ts, kind, save_id, source, outcome, payload)
      VALUES (?, 'save.ingest.completed', ?, ?, ?, ?)`,
    );
    const add = (
      ts: number,
      saveId: string,
      source = "youtube",
      outcome = "complete",
    ) =>
      insert.run(
        ts,
        saveId,
        source,
        outcome,
        JSON.stringify({
          kind: "save.ingest.completed",
          saveId,
          source,
          outcome,
          url: `https://example.com/${saveId}`,
        }),
      );
    for (let index = 0; index < 5; index += 1) add(index, `save-${index}`);
    add(10, "save-0");
    add(11, "imported", "local");
    add(12, "failed", "youtube", "failed");
  });

  afterAll(async () => {
    closeDb();
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("counts every Save in the history, once, on the first page", async () => {
    const history = downloadsQueries["downloads.history"];
    const first = await history({ limit: 2 });
    expect(first.rows.map((row) => row.saveId)).toEqual(["save-0", "save-4"]);
    expect(first.total).toBe(5);

    const second = await history({ limit: 2, cursor: first.nextCursor });
    expect(second.rows.map((row) => row.saveId)).toEqual(["save-3", "save-2"]);
    expect(second.total).toBeNull();
  });

  it("counts only the Saves that match a search", async () => {
    const found = await downloadsQueries["downloads.history"]({ q: "save-3" });
    expect(found.total).toBe(1);
  });
});
