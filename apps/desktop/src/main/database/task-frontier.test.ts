import { OPS } from "@pond/schema/db";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { migratePond } from "./migrations";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const RowSchema = z.object({ op: z.enum(OPS) });

describe.skipIf(!nativeSqliteAvailable())("task frontier", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    migratePond(db);
    db.exec(
      "INSERT INTO saves (id, source, source_id, url) VALUES ('one', 'web', 'one', ''), ('two', 'web', 'two', '')",
    );
  });

  afterEach(() => db.close());

  function add(saveId: string, op: string, status = "pending") {
    db.prepare(
      "INSERT INTO tasks (id, save_id, source, op, status) VALUES (?, ?, 'web', ?, ?)",
    ).run(`${saveId}-${op}`, saveId, op, status);
  }

  function settle(op: string, status: string) {
    db.prepare("UPDATE tasks SET status = ? WHERE id = ?").run(
      status,
      `one-${op}`,
    );
  }

  function next(saveId = "one") {
    return z
      .array(RowSchema)
      .parse(
        db
          .prepare(
            `SELECT op FROM tasks
            WHERE save_id = ? AND is_next = 1 AND status NOT IN ('done', 'cancelled')`,
          )
          .all(saveId),
      )
      .map((row) => row.op);
  }

  it("marks the earliest op however the tasks were added", () => {
    add("one", "finalize");
    expect(next()).toEqual(["finalize"]);
    add("one", "fetch_blobs");
    add("one", "harvest_metadata", "done");
    add("one", "ensure_poster");
    expect(next()).toEqual(["fetch_blobs"]);
    expect(next("two")).toEqual([]);
  });

  it("moves on once a task is done or cancelled, and waits behind any other status", () => {
    for (const op of ["harvest_metadata", "fetch_blobs", "finalize"]) {
      add("one", op);
    }
    for (const status of ["running", "deferred", "blocked", "dead"]) {
      settle("harvest_metadata", status);
      expect(next()).toEqual(["harvest_metadata"]);
    }
    settle("harvest_metadata", "done");
    expect(next()).toEqual(["fetch_blobs"]);
    settle("fetch_blobs", "cancelled");
    expect(next()).toEqual(["finalize"]);
    settle("finalize", "done");
    expect(next()).toEqual([]);
  });

  it("moves back when an earlier task is reopened", () => {
    add("one", "harvest_metadata", "done");
    add("one", "fetch_blobs");
    settle("harvest_metadata", "pending");
    expect(next()).toEqual(["harvest_metadata"]);
  });

  it("moves on when a task is deleted and lets a Save take its tasks with it", () => {
    add("one", "harvest_metadata");
    add("one", "fetch_blobs");
    db.exec("DELETE FROM tasks WHERE id = 'one-harvest_metadata'");
    expect(next()).toEqual(["fetch_blobs"]);
    db.exec("DELETE FROM saves WHERE id = 'one'");
    expect(next()).toEqual([]);
  });

  it("settles every task in one statement without leaving one behind", () => {
    for (const op of OPS) add("one", op);
    db.exec("UPDATE tasks SET status = 'cancelled'");
    expect(next()).toEqual([]);
    db.exec("UPDATE tasks SET status = 'pending'");
    expect(next()).toEqual(["harvest_metadata"]);
  });

  it("fills in an index made before tasks carried the mark", () => {
    db.exec(`
      DROP TRIGGER tasks_next_insert;
      DROP TRIGGER tasks_next_finish;
      DROP TRIGGER tasks_next_reopen;
      DROP TRIGGER tasks_next_delete;
      DROP INDEX tasks_next_idx;
      ALTER TABLE tasks DROP COLUMN is_next;
    `);
    add("one", "finalize");
    add("one", "fetch_blobs");
    add("one", "harvest_metadata", "done");
    add("two", "fetch_avatar");
    migratePond(db);
    expect(next()).toEqual(["fetch_blobs"]);
    expect(next("two")).toEqual(["fetch_avatar"]);
  });
});
