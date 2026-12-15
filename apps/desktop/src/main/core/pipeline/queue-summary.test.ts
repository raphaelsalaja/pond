import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migratePond } from "../../database/migrations";
import { queryQueueSummary } from "./queue-summary";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())("queryQueueSummary", () => {
  let sqlite: Database.Database;

  beforeEach(() => {
    sqlite = new Database(":memory:");
    migratePond(sqlite);
  });

  afterEach(() => sqlite.close());

  function seed(
    id: string,
    saveStatus: string,
    taskStatus: string,
    deletedAt: number | null = null,
  ) {
    sqlite
      .prepare(
        `INSERT INTO saves (id, source, source_id, url, status, deleted_at)
        VALUES (?, 'twitter', ?, ?, ?, ?)`,
      )
      .run(id, id, `https://x.com/a/status/${id}`, saveStatus, deletedAt);
    sqlite
      .prepare(
        `INSERT INTO tasks (
          id, save_id, source, op, status, attempts, max_attempts,
          next_run_at, created_at, updated_at
        ) VALUES (?, ?, 'twitter', 'harvest_metadata', ?, 0, 5, 0, 0, 0)`,
      )
      .run(`task-${id}`, id, taskStatus);
  }

  it("leaves completed and trashed saves out of the actionable count", () => {
    seed("ingesting", "ingesting", "pending");
    seed("failed", "failed", "dead");
    seed("complete", "complete", "deferred");
    seed("trashed", "failed", "blocked", 1);

    expect(queryQueueSummary(sqlite).actionable).toBe(2);
  });

  it("counts a save once when several of its tasks are active", () => {
    seed("duplicate", "failed", "pending");
    sqlite
      .prepare(
        `INSERT INTO tasks (
          id, save_id, source, op, status, attempts, max_attempts,
          next_run_at, created_at, updated_at
        ) VALUES ('task-duplicate-download', 'duplicate', 'twitter', 'fetch_blobs', 'running', 0, 5, 0, 0, 0)`,
      )
      .run();

    expect(queryQueueSummary(sqlite).actionable).toBe(1);
  });

  it("counts again after another connection writes", () => {
    const directory = mkdtempSync(join(tmpdir(), "pond-queue-summary-"));
    const here = new Database(join(directory, "index.db"));
    const there = new Database(join(directory, "index.db"));
    try {
      here.pragma("journal_mode = WAL");
      migratePond(here);
      expect(queryQueueSummary(here).waiting).toBe(0);
      there.exec(`
        INSERT INTO saves (id, source, source_id, url) VALUES ('one', 'web', 'one', '');
        INSERT INTO tasks (id, save_id, source, op) VALUES ('task', 'one', 'web', 'finalize');
      `);
      expect(queryQueueSummary(here).waiting).toBe(1);
    } finally {
      here.close();
      there.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("counts again after a write and answers from the last count until then", () => {
    seed("first", "ingesting", "pending");
    const first = queryQueueSummary(sqlite);
    expect(queryQueueSummary(sqlite)).toBe(first);

    sqlite.prepare("UPDATE tasks SET status = 'running'").run();
    expect(queryQueueSummary(sqlite)).toMatchObject({ running: 1, waiting: 0 });

    sqlite.prepare("DELETE FROM tasks").run();
    expect(queryQueueSummary(sqlite)).toMatchObject({
      running: 0,
      actionable: 0,
    });
  });
});
