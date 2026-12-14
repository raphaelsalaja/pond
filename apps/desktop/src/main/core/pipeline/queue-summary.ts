import { QueueSummarySchema } from "@shared/queue-contracts";
import type { QueueSummary } from "@shared/queue-contracts";
import type Database from "better-sqlite3";
import { getDb } from "../../db";

export async function readQueueSummary(): Promise<QueueSummary> {
  return queryQueueSummary((await getDb()).$raw);
}

const QUICK_RETRY = "('retry_backoff', 'worker_capacity')";
const ACTIVE = "('pending', 'deferred', 'running', 'blocked', 'dead')";

/**
 * The sidebar polls this every 2 s on the main process. Count active tasks before joining Saves;
 * CROSS JOIN keeps SQLite from reordering that lookup back into a Save scan.
 */
export function queryQueueSummary(sqlite: Database.Database): QueueSummary {
  return QueueSummarySchema.parse(
    sqlite
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM tasks WHERE status = 'running') AS running,
          (SELECT COUNT(*) FROM tasks WHERE status = 'pending')
            + (SELECT COUNT(*) FROM tasks
              WHERE status = 'deferred' AND deferred_reason IN ${QUICK_RETRY})
            AS waiting,
          (SELECT COUNT(*) FROM tasks
            WHERE status = 'deferred' AND deferred_reason NOT IN ${QUICK_RETRY})
            AS parked,
          (SELECT COUNT(*) FROM tasks WHERE status = 'blocked') AS failed,
          (SELECT COUNT(*) FROM tasks WHERE status = 'cancelled') AS cancelled,
          (SELECT COUNT(*) FROM tasks WHERE status = 'dead') AS dead,
          (
            SELECT COUNT(*)
            FROM (
              SELECT DISTINCT save_id
              FROM tasks
              WHERE status IN ${ACTIVE}
            ) active_saves
            CROSS JOIN saves s ON s.id = active_saves.save_id
            WHERE s.status != 'complete'
              AND s.deleted_at IS NULL
          ) AS actionable`,
      )
      .get(),
  );
}
