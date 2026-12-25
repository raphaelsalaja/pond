import { saves, syncActions } from "@pond/schema/db";
import { eq, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import { ulid } from "ulid";
import { getDb } from "../../db";
import { withRawSlim } from "../../lib/raw-slim";
import { broadcastSyncAction, withMutationScope } from "../executor";
import { isFreshHarvest } from "./harvest-freshness";
import { kickReconciler } from "./reconciler-client";

/** A download you canceled or skipped, or one an import filter skipped, with no step still running. */
const STOPPED_SAVE_SQL = `
  saves.id = @saveId
  AND saves.deleted_at IS NULL
  AND (
    saves.status = 'skipped'
    OR (
      saves.status IN ('failed', 'ingesting')
      AND EXISTS (
        SELECT 1 FROM tasks
        WHERE tasks.save_id = saves.id AND tasks.status = 'cancelled'
      )
    )
  )
  AND NOT EXISTS (
    SELECT 1 FROM tasks
    WHERE tasks.save_id = saves.id AND tasks.status = 'running'
  )`;

/**
 * Finished steps stay finished, except reading the page: a list filter skips a Save before that step
 * captures anything, and signed media links expire before a download resumed days later can use them.
 */
const REOPENED_TASK_SQL = `
  save_id = @saveId
  AND (
    status IN ('cancelled', 'dead', 'blocked')
    OR (
      status = 'done'
      AND op = 'harvest_metadata'
      AND (
        @captured = 0
        OR (
          @fresh = 0
          AND EXISTS (
            SELECT 1 FROM tasks AS media
            WHERE
              media.save_id = @saveId
              AND media.op IN ('fetch_blobs', 'fetch_video_ytdlp')
              AND media.status != 'done'
          )
        )
      )
    )
  )`;

const REOPEN_TASKS_SQL = `
  UPDATE tasks
  SET
    status = 'pending',
    attempts = 0,
    generation_id = NULL,
    payload = json_set(
      CASE
        WHEN json_valid(payload) AND json_type(payload) = 'object'
          THEN payload
        ELSE '{}'
      END,
      '$.resumed',
      json('true')
    ),
    cancellation_fence = cancellation_fence + 1,
    deferred_reason = NULL,
    lease_owner = NULL,
    lease_token = NULL,
    lease_expires_at = NULL,
    heartbeat_at = NULL,
    started_at = NULL,
    failed_at = NULL,
    completed_at = NULL,
    last_error = NULL,
    next_run_at = @at,
    updated_at = @at
  WHERE ${REOPENED_TASK_SQL}`;

/** Saves resumed per commit. */
const SAVES_PER_COMMIT = 200;

/** Queues downloads that were canceled or skipped again, behind the ones already waiting. */
export async function resumeStoppedSaves(
  ids: ReadonlyArray<string>,
): Promise<number> {
  const unique = [...new Set(ids)];
  let resumed = 0;
  for (let at = 0; at < unique.length; at += SAVES_PER_COMMIT) {
    resumed += await resumeTogether(unique.slice(at, at + SAVES_PER_COMMIT));
  }
  if (resumed > 0) kickReconciler();
  log.info("[pond pipeline:enqueue] resumed stopped saves", { resumed });
  return resumed;
}

/** Moves each Save and its tasks together, because the orphan sweep ends pending tasks of a Save that isn't ingesting. */
function resumeTogether(ids: ReadonlyArray<string>): Promise<number> {
  return withMutationScope(async () => {
    const db = await getDb();
    const now = new Date();
    const actions = db.$raw
      .transaction(() => {
        const reopenTasks = db.$raw.prepare(REOPEN_TASKS_SQL);
        const isStopped = db.$raw.prepare(
          `SELECT 1 FROM saves WHERE ${STOPPED_SAVE_SQL}`,
        );
        const readSave = db
          .select({
            rawJson: saves.rawJson,
            status: saves.status,
            ingestStartedAt: saves.ingestStartedAt,
            ingestCompletedAt: saves.ingestCompletedAt,
          })
          .from(saves)
          .where(eq(saves.id, sql.placeholder("saveId")))
          .prepare();
        const changes = ids.flatMap((saveId) => {
          if (isStopped.get({ saveId }) === undefined) return [];
          const save = readSave.get({ saveId });
          if (!save) return [];
          const at = now.getTime();
          const reopened = reopenTasks.run({
            saveId,
            at,
            captured: save.rawJson?.capture ? 1 : 0,
            fresh: isFreshHarvest(save.rawJson, at) ? 1 : 0,
          });
          if (reopened.changes === 0) return [];
          const patch = {
            status: "ingesting" as const,
            ingestStartedAt: now,
            ingestCompletedAt: null,
            rawJson: save.rawJson && {
              ...save.rawJson,
              importFilter: undefined,
            },
          };
          db.update(saves)
            .set(withRawSlim(patch))
            .where(eq(saves.id, saveId))
            .run();
          return {
            modelName: "save" as const,
            modelId: saveId,
            action: "U" as const,
            data: patch,
            prevData: save,
            actor: "system" as const,
            actorReason: "user:resume-ingest",
            batchId: ulid(),
          };
        });
        if (changes.length === 0) return [];
        /** SQLite doesn't promise the order of returned rows. */
        return db
          .insert(syncActions)
          .values(changes)
          .returning()
          .all()
          .sort((left, right) => left.id - right.id);
      })
      .immediate();
    for (const action of actions) broadcastSyncAction(action);
    return actions.length;
  });
}
