import { SAVE_STATUSES } from "@pond/schema/db";
import { QueueSummarySchema } from "@shared/queue-contracts";
import type { QueueSummary } from "@shared/queue-contracts";
import type Database from "better-sqlite3";
import { z } from "zod";
import { getDb } from "../../db";

export async function readQueueSummary(): Promise<QueueSummary> {
  return queryQueueSummary((await getDb()).$raw);
}

const QUICK_RETRY = "('retry_backoff', 'worker_capacity')";
const ACTIVE = "('pending', 'deferred', 'running', 'blocked', 'dead')";
const USER_GATED_DEFERRAL =
  "('queue_paused', 'source_paused', 'auth_required')";
/**
 * Work that advances without the user: dead tasks wait for an explicit retry, blocked ones for a
 * sign-in, and user-gated deferrals resume only when the user unpauses or signs in.
 */
const SELF_PROGRESSING_TASK = `(tasks.status IN ('pending', 'running')
                OR (tasks.status = 'deferred' AND (tasks.deferred_reason IS NULL
                  OR tasks.deferred_reason NOT IN ${USER_GATED_DEFERRAL})))`;
const UNFINISHED_SAVE = `(${SAVE_STATUSES.filter(
  (status) => status !== "complete",
)
  .map((status) => `'${status}'`)
  .join(", ")})`;

const StampSchema = z.object({ changes: z.number(), version: z.number() });

const lastSummary = new WeakMap<
  Database.Database,
  { stamp: string; summary: QueueSummary }
>();

/** Moves whenever this connection writes a row or another one commits. */
function writeStamp(sqlite: Database.Database): string {
  const { changes, version } = StampSchema.parse(
    sqlite
      .prepare(
        "SELECT total_changes() AS changes, data_version AS version FROM pragma_data_version",
      )
      .get(),
  );
  return `${changes}:${version}`;
}

/**
 * The sidebar polls this every 2 s on the main process, so an index nobody has written to since
 * the last poll answers from that poll.
 */
export function queryQueueSummary(sqlite: Database.Database): QueueSummary {
  const stamp = writeStamp(sqlite);
  const last = lastSummary.get(sqlite);
  if (last?.stamp === stamp) return last.summary;
  const summary = countQueue(sqlite);
  lastSummary.set(sqlite, { stamp, summary });
  return summary;
}

/** Walks unfinished Saves on `saves_live_idx` and stops at each one's first active task. */
function countQueue(sqlite: Database.Database): QueueSummary {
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
            SELECT COUNT(*) FROM saves INDEXED BY saves_live_idx
            WHERE saves.status IN ${UNFINISHED_SAVE}
              AND saves.deleted_at IS NULL
              AND EXISTS (
                SELECT 1 FROM tasks
                WHERE tasks.save_id = saves.id AND tasks.status IN ${ACTIVE}
              )
          ) AS actionable,
          (
            SELECT COUNT(*) FROM saves INDEXED BY saves_live_idx
            WHERE saves.status IN ${UNFINISHED_SAVE}
              AND saves.deleted_at IS NULL
              AND EXISTS (
                SELECT 1 FROM tasks
                WHERE tasks.save_id = saves.id AND ${SELF_PROGRESSING_TASK}
              )
          ) AS progressing`,
      )
      .get(),
  );
}
