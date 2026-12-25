import type { Op } from "@pond/schema/db";
import { net } from "electron";
import type { DueTask } from "./reconciler-config";
import { isSourceTask } from "./source-tasks";

/** Some VPNs and virtual adapters make a connected computer look offline, so waiting work gets another try this often. */
const RETEST_MS = 15 * 60_000;
/** One dead link must not hold the downloads queued behind it, so they get a turn to show that the connection works. */
const FAILURES_TO_HOLD = 3;

/** When this outage was first noticed, or null while online. */
let offlineSince: number | null = null;
let lastOfflineAt = 0;
let heldUntil = 0;
let failures = 0;
/** A site answered during this "outage", so the operating system is wrong about it. */
let disproved = false;

function isOffline(): boolean {
  if (net.isOnline()) {
    offlineSince = null;
    heldUntil = 0;
    failures = 0;
    disproved = false;
    return false;
  }
  if (disproved) return false;
  const now = Date.now();
  offlineSince ??= now;
  lastOfflineAt = now;
  return true;
}

/** True once a few downloads have failed offline, until the connection returns or the next try is due. */
export function isWaitingForConnection(): boolean {
  return isOffline() && Date.now() < heldUntil;
}

/** Whether work that began at `startedAt` and failed was cut off by an outage, even one that has ended since. */
export function lostConnectionSince(startedAt: number): boolean {
  if (!isOffline()) {
    /** A clock set back would leave the outage in the future, where it would excuse every failure until then. */
    return (
      !disproved && startedAt <= lastOfflineAt && lastOfflineAt <= Date.now()
    );
  }
  if (Date.now() < heldUntil) return true;
  failures += 1;
  if (failures === FAILURES_TO_HOLD) {
    failures = 0;
    heldUntil = Date.now() + RETEST_MS;
  }
  return true;
}

/** Requests cut off by sleep fail after waking, often once the connection is already back. */
export function noteConnectionGap(): void {
  lastOfflineAt = Date.now();
}

/** Names without a dot, which includes `localhost` and IPv6 addresses, and the names and IPv4 ranges kept for private networks. */
const LOCAL_HOST =
  /^[^.]+$|\.(?:local|localhost|test|internal|lan|home\.arpa)$|^(?=[\d.]+$)(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./;

/** Any answer to a request sent since the outage began proves the connection works, even an error page. This computer and its network can answer without one. */
export function noteSiteAnswered(startedAt: number, url?: string): void {
  if (url && LOCAL_HOST.test(new URL(url).hostname)) return;
  if (isOffline() && offlineSince !== null && startedAt > offlineSince) {
    disproved = true;
  }
}

const LOCAL_OPS: ReadonlySet<Op> = new Set<Op>([
  "render_text_cover",
  "finalize",
]);

/** Source tasks are left out: some finish from what Pond already holds, which only the claim can tell. */
export function isMediaDownload(op: Op): boolean {
  return !isSourceTask(op) && !LOCAL_OPS.has(op);
}

export function needsConnection(task: Pick<DueTask, "op" | "local">): boolean {
  return isSourceTask(task.op) ? !task.local : isMediaDownload(task.op);
}
