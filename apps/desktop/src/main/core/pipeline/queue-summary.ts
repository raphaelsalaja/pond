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
 * The sidebar polls this every 2 s. Counting each status through its index, and each Save once,
 * reads about a third of what one pass over every wide task row did.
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
            SELECT COUNT(*) FROM saves s
            WHERE s.status != 'complete'
              AND s.deleted_at IS NULL
              AND EXISTS (
                SELECT 1 FROM tasks t
                WHERE t.save_id = s.id AND t.status IN ${ACTIVE}
              )
          ) AS actionable`,
      )
      .get(),
  );
}
