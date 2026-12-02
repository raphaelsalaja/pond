import { saves, tasks } from "@pond/schema/db";
import type { TaskStatus } from "@pond/schema/db";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { loadSaveFailure } from "./healable-saves";

function nativeSqliteAvailable(): boolean {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const databases: Array<Database.Database> = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function saveWithTasks(
  rows: ReadonlyArray<{
    op: "capture_tweet" | "fetch_blobs" | "finalize";
    status: TaskStatus;
    lastError?: string;
    failedAt?: Date;
  }>,
) {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  initializePondSchema(sqlite, () => false);
  const db = wrapSqlite(sqlite);
  db.insert(saves)
    .values({
      id: "save",
      source: "twitter",
      sourceId: "1",
      url: "https://x.com/a/status/1",
      status: "failed",
    })
    .run();
  rows.forEach((row, index) => {
    db.insert(tasks)
      .values({
        id: `task-${index}`,
        saveId: "save",
        source: "twitter",
        op: row.op,
        status: row.status,
        attempts: row.lastError ? 1 : 0,
        lastError: row.lastError ?? null,
        failedAt: row.failedAt ?? null,
        updatedAt: new Date(1),
      })
      .run();
  });
  return db;
}

describe.skipIf(!nativeSqliteAvailable())("loadSaveFailure", () => {
  it("marks a Save whose download died over the size limit as terminal", () => {
    const db = saveWithTasks([
      { op: "capture_tweet", status: "done" },
      {
        op: "fetch_blobs",
        status: "dead",
        lastError:
          "TerminalError: fetch-blobs: 1/1 media over the download size limit",
        failedAt: new Date(5000),
      },
      { op: "finalize", status: "pending" },
    ]);

    expect(loadSaveFailure(db, "save")).toEqual({
      terminal: true,
      failedAt: new Date(5000),
    });
  });

  it("keeps a transient death retryable and reports its latest failure", () => {
    const db = saveWithTasks([
      {
        op: "capture_tweet",
        status: "dead",
        lastError: "TransientError: timed out",
        failedAt: new Date(2000),
      },
      {
        op: "fetch_blobs",
        status: "deferred",
        lastError: "TerminalError: not dead yet",
        failedAt: new Date(9000),
      },
    ]);

    expect(loadSaveFailure(db, "save")).toEqual({
      terminal: false,
      failedAt: new Date(9000),
    });
  });
});
