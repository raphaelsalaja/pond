import type { Op, Source } from "@pond/schema/db";
import { domainFromUrl } from "@pond/schema/domain";
import type Database from "better-sqlite3";
import { z } from "zod";
import { freshHarvestCutoff, LOCAL_TASK_SQL } from "./source-tasks";

/**
 * The web Source spans every site, so its per-Source budgets cannot stop a
 * bulk refresh from sending one storefront many parallel requests. Network work
 * for web Saves also shares a small budget per host.
 */
export const MAX_INFLIGHT_PER_WEB_HOST = 2;

/** Ops that request the Save's page or its media from the Save's site. */
const HOST_LIMITED_OPS: ReadonlySet<Op> = new Set<Op>([
  "harvest_metadata",
  "archive_page",
  "fetch_blobs",
  "fetch_video_ytdlp",
]);

export interface WebHostTask {
  /** The Source of the Save, which owns the URL. */
  saveSource: Source;
  op: Op;
  url: string;
}

/** The host whose budget a task spends, or null when it has no per-host limit. */
export function webHostFor(task: WebHostTask): string | null {
  if (task.saveSource !== "web") return null;
  if (!HOST_LIMITED_OPS.has(task.op)) return null;
  return domainFromUrl(task.url);
}

export interface WebHostSlots {
  /** Whether the task may start without exceeding its host's budget. */
  admits(task: WebHostTask): boolean;
  /** Counts a started task against its host's budget. */
  occupy(task: WebHostTask): void;
}

export function createWebHostSlots(
  running: Iterable<WebHostTask>,
  limit: number = MAX_INFLIGHT_PER_WEB_HOST,
): WebHostSlots {
  const inflight = new Map<string, number>();
  const occupy = (task: WebHostTask): void => {
    const host = webHostFor(task);
    if (!host) return;
    inflight.set(host, (inflight.get(host) ?? 0) + 1);
  };
  for (const task of running) occupy(task);
  return {
    admits(task) {
      const host = webHostFor(task);
      if (!host) return true;
      return (inflight.get(host) ?? 0) < limit;
    },
    occupy,
  };
}

const HostRequestSchema = z.object({ id: z.string(), url: z.string() });

/**
 * A site that limits Pond answers for all of its links, so its other queued page requests wait as long as the one it
 * turned away. Otherwise each of them would ask once more only to be turned away too.
 */
export function holdWebHostSync(
  sqlite: Database.Database,
  saveId: string,
  at: number,
  ms: number,
): void {
  const url = z
    .string()
    .optional()
    .parse(
      sqlite
        .prepare("SELECT url FROM saves WHERE id = ? AND source = 'web'")
        .pluck()
        .get(saveId),
    );
  const host = domainFromUrl(url);
  if (!host) return;
  const until = at + ms;
  const queued = z.array(HostRequestSchema).parse(
    sqlite
      .prepare(
        `SELECT tasks.id, saves.url
        FROM tasks INDEXED BY tasks_next_idx
        CROSS JOIN saves ON saves.id = tasks.save_id
        WHERE tasks.is_next = 1
          AND tasks.status IN ('pending', 'deferred')
          AND tasks.source = 'web'
          AND tasks.op IN ('harvest_metadata', 'archive_page')
          AND tasks.next_run_at < @until
          AND saves.source = 'web'
          AND saves.url LIKE '%' || @host || '%'
          AND (
            tasks.op != 'harvest_metadata'
            OR NOT COALESCE((${LOCAL_TASK_SQL.harvest_metadata}), 0)
          )`,
      )
      .all({ until, host, freshAfter: freshHarvestCutoff(at) }),
  );
  const ids = queued.flatMap((task) =>
    domainFromUrl(task.url) === host ? [task.id] : [],
  );
  sqlite
    .prepare(
      `UPDATE tasks
      SET
        status = 'deferred',
        deferred_reason = 'retry_backoff',
        next_run_at = ?,
        updated_at = ?
      WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .run(until, at, JSON.stringify(ids));
}
