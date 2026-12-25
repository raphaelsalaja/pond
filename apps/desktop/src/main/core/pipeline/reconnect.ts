import { tasks } from "@pond/schema/db";
import { and, eq, gt, gte, inArray, ne, sql } from "drizzle-orm";
import { net } from "electron";
import type { Db } from "../../db";
import { dropFailurePauses } from "./rate-governor";
import { endFailurePausesSync } from "./source-admission";

/** The last time this computer was seen online, or when Pond first looked. */
let onlineAt: number | null = null;
let offline = false;

/**
 * Runs what failed during an outage as soon as the connection returns, instead of when its backoff
 * ends. Each download gets back the attempt it last used, or a connection that keeps dropping would
 * use them all up faster than waiting did. A Source the outage paused gets its usual trial request.
 */
export function retryAfterOutage(db: Db): number {
  const now = Date.now();
  onlineAt ??= now;
  if (!net.isOnline()) {
    offline = true;
    return 0;
  }
  const since = new Date(onlineAt);
  onlineAt = now;
  if (!offline) return 0;
  offline = false;
  const at = new Date(now);
  return db.transaction((tx) => {
    const sources = endFailurePausesSync(db.$raw, since.getTime(), now);
    dropFailurePauses(sources);
    const waiting = and(
      eq(tasks.status, "deferred"),
      gt(tasks.nextRunAt, at),
      gte(tasks.updatedAt, since),
    );
    const paused = tx
      .update(tasks)
      .set({ nextRunAt: at, updatedAt: at })
      .where(
        and(
          waiting,
          eq(tasks.deferredReason, "breaker_open"),
          inArray(tasks.source, sources),
        ),
      )
      .run();
    const failed = tx
      .update(tasks)
      .set({
        attempts: sql`max(0, ${tasks.attempts} - 1)`,
        nextRunAt: at,
        updatedAt: at,
      })
      .where(
        and(
          waiting,
          eq(tasks.deferredReason, "retry_backoff"),
          ne(tasks.op, "finalize"),
        ),
      )
      .run();
    return paused.changes + failed.changes;
  });
}
