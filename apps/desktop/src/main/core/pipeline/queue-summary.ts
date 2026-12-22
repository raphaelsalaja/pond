import { SAVE_STATUSES } from "@pond/schema/db";
import { QueueSummarySchema } from "@shared/queue-contracts";
import type { QueueSummary } from "@shared/queue-contracts";
import type Database from "better-sqlite3";
import { z } from "zod";
import { getDb } from "../../db";
import { SOURCE_TASK_OPS } from "./source-tasks";

export async function readQueueSummary(): Promise<QueueSummary> {
  return queryQueueSummary((await getDb()).$raw);
}

const QUICK_RETRY = "('retry_backoff', 'worker_capacity')";
const SOURCE_OPS = `(${SOURCE_TASK_OPS.map((op) => `'${op}'`).join(", ")})`;
/**
 * Work the user stopped themself: a source paused by hand starts nothing, a pause of everything
 * only holds steps that read the site, and a paused retry waits for its resume.
 */
const PAUSED_TASK = `(tasks.status IN ('pending', 'deferred') AND (
                COALESCE(tasks.deferred_reason, '') IN ('queue_paused', 'source_paused')
                OR tasks.source IN (SELECT source FROM source_gates
                  WHERE state = 'paused' AND reason = 'manual')
                OR (tasks.op IN ${SOURCE_OPS} AND tasks.source IN (
                  SELECT source FROM source_gates WHERE state = 'paused'))
                OR COALESCE(tasks.generation_id, '') IN (
                  SELECT id FROM queue_generations WHERE status = 'paused')))`;
/** Dead tasks wait for an explicit retry, and the others for a sign-in. */
const STUCK_TASK = `(tasks.status IN ('blocked', 'dead')
                OR (tasks.status = 'deferred' AND
                  COALESCE(tasks.deferred_reason, '') = 'auth_required'))`;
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

/**
 * Walks unfinished Saves on `saves_live_idx` and judges each by its next task, since the ones
 * behind it stay pending however long it waits.
 */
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
          live.actionable,
          live.progressing,
          live.stuck
        FROM (
          SELECT
            COUNT(*) AS actionable,
            COALESCE(SUM(NOT ${STUCK_TASK} AND NOT ${PAUSED_TASK}), 0) AS progressing,
            COALESCE(SUM(${STUCK_TASK}), 0) AS stuck
          FROM saves INDEXED BY saves_live_idx
          CROSS JOIN tasks ON tasks.save_id = saves.id
          WHERE saves.status IN ${UNFINISHED_SAVE}
            AND saves.deleted_at IS NULL
            AND tasks.is_next = 1
            AND tasks.status NOT IN ('done', 'cancelled')
        ) AS live`,
      )
      .get(),
  );
}
