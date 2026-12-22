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
    deferredReason: string | null = null,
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
          next_run_at, created_at, updated_at, deferred_reason
        ) VALUES (?, ?, 'twitter', 'harvest_metadata', ?, 0, 5, 0, 0, 0, ?)`,
      )
      .run(`task-${id}`, id, taskStatus, deferredReason);
  }

  it("leaves completed and trashed saves out of the actionable count", () => {
    seed("ingesting", "ingesting", "pending");
    seed("failed", "failed", "dead");
    seed("complete", "complete", "deferred");
    seed("trashed", "failed", "blocked", 1);

    expect(queryQueueSummary(sqlite).actionable).toBe(2);
  });

  it("counts only work that progresses on its own as progressing", () => {
    seed("queued", "ingesting", "pending");
    seed("retrying", "failed", "pending");
    seed("backoff", "ingesting", "deferred", null, "retry_backoff");
    seed("budget", "ingesting", "deferred", null, "source_budget");
    seed("breaker", "ingesting", "deferred", null, "breaker_open");
    seed("capacity", "ingesting", "deferred", null, "worker_capacity");
    seed("unreasoned", "ingesting", "deferred");
    seed("running", "ingesting", "running");
    seed("terminal", "failed", "dead");
    seed("signin", "ingesting", "blocked");
    seed("pausedqueue", "ingesting", "deferred", null, "queue_paused");
    seed("pausedsource", "ingesting", "deferred", null, "source_paused");
    seed("authdefer", "ingesting", "deferred", null, "auth_required");

    const summary = queryQueueSummary(sqlite);
    expect(summary.actionable).toBe(13);
    expect(summary.progressing).toBe(8);
    expect(summary.stuck).toBe(3);
  });

  /** A Save as the planner queues it, with the media and finalize steps behind the harvest. */
  function seedPlanned(
    id: string,
    harvest: string,
    deferredReason: string | null = null,
  ) {
    seed(id, "ingesting", harvest, null, deferredReason);
    for (const op of ["fetch_blobs", "finalize"]) {
      sqlite
        .prepare(
          `INSERT INTO tasks (id, save_id, source, op, status, next_run_at)
          VALUES (?, ?, 'twitter', ?, 'pending', 0)`,
        )
        .run(`${op}-${id}`, id, op);
    }
  }

  function gate(state: string, reason: string) {
    sqlite
      .prepare(
        `INSERT INTO source_gates (source, state, reason, version, updated_at)
        VALUES ('twitter', ?, ?, 1, 0)`,
      )
      .run(state, reason);
  }

  it("holds a paused source's saves without calling them stuck", () => {
    seedPlanned("harvest", "pending");
    seedPlanned("media", "done");
    gate("paused", "manual");

    expect(queryQueueSummary(sqlite)).toMatchObject({
      actionable: 2,
      progressing: 0,
      stuck: 0,
    });
  });

  it("holds only the steps that read the site while everything is paused", () => {
    seedPlanned("harvest", "pending");
    seedPlanned("held", "deferred", "source_paused");
    seedPlanned("media", "done");
    gate("paused", "global_pause");

    expect(queryQueueSummary(sqlite)).toMatchObject({
      actionable: 3,
      progressing: 1,
      stuck: 0,
    });
  });

  it("keeps counting a running task after its source is paused", () => {
    seedPlanned("running", "running");
    gate("paused", "manual");

    expect(queryQueueSummary(sqlite).progressing).toBe(1);
  });

  it("counts saves behind a sign-in stop as stuck", () => {
    seedPlanned("signin", "deferred", "auth_required");
    gate("open", "auth_required");

    expect(queryQueueSummary(sqlite)).toMatchObject({
      actionable: 1,
      progressing: 0,
      stuck: 1,
    });
  });

  it("holds a paused retry without calling it stuck", () => {
    seedPlanned("retry", "pending");
    sqlite.exec(`
      INSERT INTO queue_generations (id, kind, status, created_at, updated_at)
        VALUES ('retry', 'retry', 'paused', 0, 0);
      UPDATE tasks SET generation_id = 'retry';
    `);

    expect(queryQueueSummary(sqlite)).toMatchObject({
      actionable: 1,
      progressing: 0,
      stuck: 0,
    });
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
