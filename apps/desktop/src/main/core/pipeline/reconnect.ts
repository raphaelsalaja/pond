import { tasks } from "@pond/schema/db";
import type { Op } from "@pond/schema/db";
import { and, eq, gt, gte, inArray, ne, sql } from "drizzle-orm";
import { net } from "electron";
import type { Db } from "../../db";
import { dropFailurePauses } from "./rate-governor";
import { outageStart, saveOutageStart } from "./rate-governor-state";
import { TaskLeaseExpiredError } from "./reconciler-config";
import { endFailurePausesSync } from "./source-admission";

/** Some VPNs make a connected computer look offline. After this long, a dead link gives up as it would online. */
const LONGEST_OUTAGE_MS = 7 * 24 * 60 * 60_000;

const LOCAL_OPS: ReadonlySet<Op> = new Set<Op>([
  "render_text_cover",
  "finalize",
]);

/** The last time this computer was seen online, or when Pond first looked. */
let onlineAt: number | null = null;

/** Whether a download failed because of an outage. A crash still counts, or a download that crashes Pond could do so forever. */
export function failedOffline(op: Op, cause: unknown): boolean {
  return (
    !net.isOnline() &&
    !LOCAL_OPS.has(op) &&
    !(cause instanceof TaskLeaseExpiredError) &&
    Date.now() - (outageStart() ?? Date.now()) < LONGEST_OUTAGE_MS
  );
}

/**
 * Runs what failed during an outage as soon as the connection returns, instead of when its backoff
 * ends. Each download gets back the attempt it last used, or a connection that keeps dropping would
 * use them all up faster than waiting did. A Source the outage paused gets its usual trial request.
 * An outage that ends while Pond is closed is noticed when it opens.
 */
export function retryAfterOutage(db: Db): number {
  const now = Date.now();
  onlineAt ??= now;
  const outage = outageStart();
  if (!net.isOnline()) {
    if (outage === null) saveOutageStart(onlineAt);
    return 0;
  }
  onlineAt = now;
  if (outage === null) return 0;
  const since = new Date(outage);
  const at = new Date(now);
  const retried = db.transaction((tx) => {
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
  saveOutageStart(null);
  return retried;
}
