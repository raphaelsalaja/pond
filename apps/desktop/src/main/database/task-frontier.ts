import { OPS } from "@pond/schema/db";
import type Database from "better-sqlite3";
import { z } from "zod";

const DONE = "IN ('done', 'cancelled')";
const OPEN = `NOT ${DONE}`;

const opRank = (column: string) =>
  `CASE ${column} ${OPS.map((op, rank) => `WHEN '${op}' THEN ${rank}`).join(" ")} END`;

/** 0 for work the user is waiting on. `tasks_next_idx` is built on this exact text. */
export const TASK_PRIORITY_RANK = `CASE
  WHEN json_valid(payload) AND json_extract(payload, '$.priority') = 'interactive' THEN 0
  ELSE 1
END`;

const nextTaskOf = (saveId: string) =>
  `(SELECT peer.id FROM tasks AS peer
      WHERE peer.save_id = ${saveId} AND peer.status ${OPEN}
      ORDER BY ${opRank("peer.op")} LIMIT 1)`;

const promote = (saveId: string) => `
    UPDATE tasks SET is_next = 1
      WHERE id = ${nextTaskOf(saveId)} AND is_next = 0;`;

const refresh = (saveId: string) => `
    UPDATE tasks SET is_next = 0
      WHERE save_id = ${saveId} AND is_next = 1 AND id IS NOT ${nextTaskOf(saveId)};
    ${promote(saveId)}`;

/** A finished task keeps its mark, since the index leaves finished tasks out, so finishing costs one write. */
const FINISH_TRIGGER = `CREATE TRIGGER tasks_next_finish AFTER UPDATE OF status ON tasks
  WHEN old.is_next = 1 AND new.status ${DONE} AND old.status ${OPEN} BEGIN
    ${promote("new.save_id")}
  END`;

const TRIGGERS = `
  CREATE TRIGGER tasks_next_insert AFTER INSERT ON tasks WHEN new.status ${OPEN} BEGIN
    ${refresh("new.save_id")}
  END;

  CREATE TRIGGER tasks_next_reopen AFTER UPDATE OF status ON tasks
  WHEN old.status ${DONE} AND new.status ${OPEN} BEGIN
    ${refresh("new.save_id")}
  END;

  CREATE TRIGGER tasks_next_delete AFTER DELETE ON tasks
  WHEN old.is_next = 1 AND old.status ${OPEN} BEGIN
    ${promote("old.save_id")}
  END;
`;

const TriggerSchema = z.object({ sql: z.string() }).optional();
const ColumnSchema = z.object({ name: z.string() });

/**
 * A Save's tasks run in `OPS` order, so only its first unfinished task can be claimed. A large
 * import holds tens of thousands of tasks behind others, and working that out on each claim
 * froze the main thread for over 100 ms per finished task. Triggers keep `is_next` on that one
 * task instead, so a claim reads only work that is ready.
 */
export function ensureTaskFrontier(sqlite: Database.Database): void {
  const current = TriggerSchema.parse(
    sqlite
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'tasks_next_finish'",
      )
      .get(),
  );
  if (current?.sql === FINISH_TRIGGER) return;
  const columns = new Set(
    sqlite
      .prepare("PRAGMA table_info(tasks)")
      .all()
      .map((row) => ColumnSchema.parse(row).name),
  );
  sqlite.transaction(() => {
    if (!columns.has("is_next")) {
      sqlite.exec(
        "ALTER TABLE tasks ADD COLUMN is_next INTEGER NOT NULL DEFAULT 0",
      );
    }
    sqlite.exec(`
      DROP TRIGGER IF EXISTS tasks_next_insert;
      DROP TRIGGER IF EXISTS tasks_next_finish;
      DROP TRIGGER IF EXISTS tasks_next_reopen;
      DROP TRIGGER IF EXISTS tasks_next_delete;
      DROP INDEX IF EXISTS tasks_next_idx;
      UPDATE tasks SET is_next = 0 WHERE is_next = 1;
      -- One pass: SQLite takes id from the row that holds each Save's lowest rank.
      UPDATE tasks SET is_next = 1 WHERE id IN (
        SELECT id FROM (
          SELECT id, min(${opRank("op")}) FROM tasks
            WHERE status ${OPEN} GROUP BY save_id
        )
      );
      CREATE INDEX tasks_next_idx
        ON tasks(source, op, ${TASK_PRIORITY_RANK}, attempts, next_run_at, created_at)
        WHERE is_next = 1 AND status IN ('pending', 'deferred');
      ${TRIGGERS}
      ${FINISH_TRIGGER};
    `);
  })();
}
