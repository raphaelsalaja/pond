import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import { eq } from "drizzle-orm";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { withMutationScope } from "../executor";
import { persistSave } from "../persist-save";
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

/** Queues downloads that were canceled or skipped again, behind the ones already waiting. */
export async function resumeStoppedSaves(
  ids: ReadonlyArray<string>,
): Promise<number> {
  let resumed = 0;
  for (const id of new Set(ids)) {
    if (await resumeStoppedSave(id)) resumed += 1;
  }
  if (resumed > 0) kickReconciler();
  log.info("[pond pipeline:enqueue] resumed stopped saves", { resumed });
  return resumed;
}

async function resumeStoppedSave(saveId: string): Promise<boolean> {
  const db = await getDb();
  const save = db
    .select({ rawJson: saves.rawJson })
    .from(saves)
    .where(eq(saves.id, saveId))
    .get();
  if (!save) return false;
  const now = new Date();
  if (!(await reopenTasks(saveId, save, now))) return false;
  await persistSave(
    saveId,
    {
      status: "ingesting",
      ingestStartedAt: now,
      ingestCompletedAt: null,
      rawJson: save.rawJson && { ...save.rawJson, importFilter: undefined },
    },
    { actorReason: "user:resume-ingest" },
  );
  return true;
}

/** Moves the Save and its tasks together, because the orphan sweep ends pending tasks of a Save that isn't ingesting. */
function reopenTasks(
  saveId: string,
  save: Pick<Save, "rawJson">,
  now: Date,
): Promise<boolean> {
  return withMutationScope(async () => {
    const db = await getDb();
    const at = now.getTime();
    return db.$raw
      .transaction(() => {
        const stopped = db.$raw
          .prepare(`SELECT 1 FROM saves WHERE ${STOPPED_SAVE_SQL}`)
          .get({ saveId });
        if (stopped === undefined) return false;
        const reopened = db.$raw
          .prepare(
            `UPDATE tasks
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
            WHERE ${REOPENED_TASK_SQL}`,
          )
          .run({
            saveId,
            at,
            captured: save.rawJson?.capture ? 1 : 0,
            fresh: isFreshHarvest(save.rawJson, at) ? 1 : 0,
          });
        if (reopened.changes === 0) return false;
        db.$raw
          .prepare("UPDATE saves SET status = 'ingesting' WHERE id = ?")
          .run(saveId);
        return true;
      })
      .immediate();
  });
}
