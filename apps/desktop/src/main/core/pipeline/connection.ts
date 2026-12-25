import type { Op } from "@pond/schema/db";
import { net } from "electron";
import type { DueTask } from "./reconciler-config";
import { isSourceTask } from "./source-tasks";

/** Some VPNs and virtual adapters make a connected computer look offline, so waiting work gets another try this often. */
const RETEST_MS = 15 * 60_000;

/** When this outage was first noticed, or null while online. */
let offlineSince: number | null = null;
let lastOfflineAt = 0;
let heldUntil = 0;
/** A site answered during this "outage", so the operating system is wrong about it. */
let disproved = false;

function isOffline(): boolean {
  if (net.isOnline()) {
    offlineSince = null;
    heldUntil = 0;
    disproved = false;
    return false;
  }
  if (disproved) return false;
  const now = Date.now();
  offlineSince ??= now;
  lastOfflineAt = now;
  return true;
}

/** True once a download has failed offline, until the connection returns or the next try is due. */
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
  heldUntil = Date.now() + RETEST_MS;
  return true;
}

/** Requests cut off by sleep fail after waking, often once the connection is already back. */
export function noteConnectionGap(): void {
  lastOfflineAt = Date.now();
}

export function noteSiteAnswered(startedAt: number): void {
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
