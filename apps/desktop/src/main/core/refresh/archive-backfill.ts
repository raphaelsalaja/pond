import { CANCEL_REASON, queueGenerations, saves, tasks } from "@pond/schema/db";
import type { NewTask } from "@pond/schema/db";
import { isWebPageSave } from "@shared/web-page-save";
import { and, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import log from "electron-log/main.js";
import { ulid } from "ulid";
import { getDb } from "../../db";
import { persistSave } from "../persist-save";
import { rependArchiveTasks } from "../pipeline/enqueue-scheduling";
import {
  archiveRetryOf,
  keepRepairCounts,
  TaskPayloadSchema,
} from "../pipeline/priority";
import type { ArchiveRetry, TaskPayload } from "../pipeline/priority";
import { kickReconciler } from "../pipeline/reconciler-client";
import { maxAttemptsFor } from "../pipeline/specs";
import { getPrefs } from "../prefs";

/** A page that failed two launches rarely archives on the third, so later tries wait. */
const MAX_LAUNCH_TRIES = 2;
const RETRY_AFTER_MS = 30 * 24 * 60 * 60_000;

interface ArchiveBackfillRuntime {
  getDb: typeof getDb;
  persistSave: typeof persistSave;
  kickReconciler: typeof kickReconciler;
}

const defaultRuntime: ArchiveBackfillRuntime = {
  getDb,
  persistSave,
  kickReconciler,
};

function launchTryDue(
  previous: ArchiveRetry | undefined,
  version: number,
  now: Date,
): boolean {
  return (
    previous?.version !== version ||
    previous.tries < MAX_LAUNCH_TRIES ||
    now.getTime() - previous.at >= RETRY_AFTER_MS
  );
}

/**
 * Queues every web Save without a current archive.
 * @remarks A launch counts its tries on the task and stops asking for a page that keeps failing. A start you asked for tries every Save.
 */
export async function startArchiveBackfill(
  trigger: "launch" | "user",
  autoArchive: () => Promise<boolean> = async () =>
    (await getPrefs()).storage.autoArchive,
  runtime: ArchiveBackfillRuntime = defaultRuntime,
): Promise<{
  ok: true;
  queued: number;
}> {
  if (!(await autoArchive())) return { ok: true, queued: 0 };
  /** archive-page pulls in the WARC stack; IPC handlers import this module at launch. */
  const { ARCHIVE_VERSION, hasWarcArchive, readArchivedMeta } =
    await import("../pipeline/workers/archive-page");
  const db = await runtime.getDb();
  /** Settled saves only: ingesting saves already have live tasks, and pending archive_page behind non-done peers would deadlock the sequential gate. */
  const rows = db
    .select({
      id: saves.id,
      source: saves.source,
      url: saves.url,
      files: saves.files,
    })
    .from(saves)
    .where(
      and(
        inArray(saves.source, ["web", "arena"]),
        inArray(saves.status, ["complete", "failed"]),
        isNull(saves.deletedAt),
      ),
    )
    .all()
    .filter((row) => isWebPageSave(row));

  const candidates: Array<{ id: string; siteArchive: boolean }> = [];
  for (const r of rows) {
    if (!hasWarcArchive(r.files)) {
      candidates.push({ id: r.id, siteArchive: false });
      continue;
    }
    const meta = await readArchivedMeta(r.id);
    if (meta.version < ARCHIVE_VERSION) {
      candidates.push({ id: r.id, siteArchive: meta.scope === "site" });
    }
  }

  if (candidates.length === 0) return { ok: true, queued: 0 };

  const now = new Date();
  let queued = 0;
  for (const { id, siteArchive } of candidates) {
    const current = db
      .select({
        status: saves.status,
        taskId: tasks.id,
        payload: tasks.payload,
      })
      .from(saves)
      .leftJoin(
        tasks,
        and(eq(tasks.saveId, saves.id), eq(tasks.op, "archive_page")),
      )
      .where(eq(saves.id, id))
      .get();
    /** An archive you asked for while this ran is already queued. */
    if (!current || current.status === "ingesting") continue;
    const previous = archiveRetryOf(current.payload);
    if (trigger === "launch" && !launchTryDue(previous, ARCHIVE_VERSION, now)) {
      continue;
    }
    const blocked = db
      .select({ id: tasks.id })
      .from(tasks)
      .leftJoin(queueGenerations, eq(queueGenerations.id, tasks.generationId))
      .where(
        and(
          eq(tasks.saveId, id),
          or(
            eq(tasks.status, "cancelled"),
            eq(tasks.lastError, CANCEL_REASON),
            and(
              ne(tasks.status, "done"),
              inArray(queueGenerations.status, [
                "paused",
                "cancelling",
                "cancelled",
              ]),
            ),
            and(
              notInArray(tasks.op, ["archive_page", "finalize"]),
              ne(tasks.status, "done"),
            ),
          ),
        ),
      )
      .get();
    if (blocked) continue;
    if (!rependArchiveTasks(db, id, now)) continue;
    let payload = current.payload;
    if (trigger === "launch") {
      const tries = previous?.version === ARCHIVE_VERSION ? previous.tries : 0;
      const counted: TaskPayload = {
        ...TaskPayloadSchema.parse(payload),
        archiveRetry: {
          version: ARCHIVE_VERSION,
          tries: tries + 1,
          at: now.getTime(),
        },
      };
      /** Only a stored site archive is crawled again as a site, so an update never drops its other pages. */
      if (!siteArchive) delete counted.scope;
      payload = counted;
    }
    if (current.taskId) {
      db.update(tasks)
        .set({
          maxAttempts: maxAttemptsFor("archive_page"),
          payload,
        })
        .where(and(eq(tasks.saveId, id), eq(tasks.op, "archive_page")))
        .run();
    } else {
      const taskRow: NewTask = {
        id: ulid(),
        saveId: id,
        source: "web",
        op: "archive_page",
        status: "pending",
        attempts: 0,
        maxAttempts: maxAttemptsFor("archive_page"),
        payload,
        nextRunAt: now,
        createdAt: now,
        updatedAt: now,
      };
      db.insert(tasks).values(taskRow).onConflictDoNothing().run();
    }
    await runtime.persistSave(
      id,
      { status: "ingesting", ingestStartedAt: now, ingestCompletedAt: null },
      { actorReason: "user:archive-backfill" },
    );
    queued += 1;
  }

  if (queued === 0) return { ok: true, queued };
  log.info("[pond archive-backfill] queued web saves for archiving", {
    queued,
  });
  runtime.kickReconciler();
  return { ok: true, queued };
}

export async function archiveSiteForSave(
  saveId: string,
  runtime: ArchiveBackfillRuntime = defaultRuntime,
): Promise<{ ok: boolean }> {
  const db = await runtime.getDb();
  const row = db
    .select({
      id: saves.id,
      source: saves.source,
      url: saves.url,
      status: saves.status,
    })
    .from(saves)
    .where(and(eq(saves.id, saveId), isNull(saves.deletedAt)))
    .get();
  if (!row || !isWebPageSave(row) || row.status !== "complete") {
    return { ok: false };
  }

  const now = new Date();
  if (!rependArchiveTasks(db, saveId, now)) return { ok: false };
  const existing = db
    .select({ id: tasks.id, payload: tasks.payload })
    .from(tasks)
    .where(and(eq(tasks.saveId, saveId), eq(tasks.op, "archive_page")))
    .get();
  const payload = keepRepairCounts(existing?.payload, { scope: "site" });
  if (existing) {
    db.update(tasks)
      .set({
        maxAttempts: maxAttemptsFor("archive_page"),
        payload,
      })
      .where(eq(tasks.id, existing.id))
      .run();
  } else {
    const taskRow: NewTask = {
      id: ulid(),
      saveId,
      source: "web",
      op: "archive_page",
      status: "pending",
      attempts: 0,
      maxAttempts: maxAttemptsFor("archive_page"),
      payload,
      nextRunAt: now,
      createdAt: now,
      updatedAt: now,
    };
    db.insert(tasks).values(taskRow).onConflictDoNothing().run();
  }

  await runtime.persistSave(
    saveId,
    { status: "ingesting", ingestStartedAt: now, ingestCompletedAt: null },
    { actorReason: "user:archive-site" },
  );
  log.info("[pond archive-backfill] queued full-site archive", { saveId });
  runtime.kickReconciler();
  return { ok: true };
}
