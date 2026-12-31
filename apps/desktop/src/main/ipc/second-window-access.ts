import { IPC } from "../../shared/constants";
import type { QueryName } from "../../shared/query-contracts";
import { userError } from "../../shared/user-error";
import { besideLibraryOfWindow } from "../lib/window-libraries";

/**
 * A second window reads and edits its own Library, and runs none of its background work.
 * The queue, scheduled fetching, watched folders, sync between computers, the storage
 * guard and the long jobs each exist once in this process, for the Library the first
 * window shows. A second window that reached them would act on that Library, or stop its
 * work, so these calls are refused there with a message that says where they work.
 */
const FIRST_WINDOW_QUERIES: ReadonlySet<QueryName> = new Set<QueryName>([
  /** Watched folders: one set of watchers, restarted for whoever edits them. */
  "autoImport.addLink",
  "autoImport.cancelLink",
  "autoImport.pickFolder",
  "autoImport.remove",
  "autoImport.set",
  "autoImport.signIn",
  /** Sync between computers is bound to the first window's Library, its key included. */
  "librarySync.connect",
  "librarySync.create",
  "librarySync.disconnect",
  "librarySync.dismissJoin",
  "librarySync.join",
  "librarySync.pairing",
  "librarySync.pause",
  "librarySync.resume",
  "librarySync.syncNow",
  /** The storage guard measures the caller's Library and then blocks the first window's fetching. */
  "storage.applyGuardPrefs",
  /** The queue and its pauses. */
  "queue.generation.cancel",
  "queue.generation.pause",
  "queue.generation.resume",
  "queue.source.pause",
  "queue.source.resume",
  /** Long jobs with one run for the whole process. */
  "rules.applyToExisting",
  "rules.cancelApply",
  "libraryHealth.check",
  "libraryHealth.recheck",
  "libraryHealth.cancel",
  "libraryHealth.retryPosters",
  "saves.splitAll",
  "saves.backfillColors",
  "saves.backfillMetadata",
  "saves.rebuildDuplicateIndex",
  "saves.rebuildTextEmbeddings",
  "arenaLinks.convert",
  "fish.run",
  /** Stops the first window's own switch. */
  "library.switchCancel",
]);

/** The same, for what a window asks outside the query registry. */
const FIRST_WINDOW_CHANNELS: ReadonlySet<string> = new Set([
  IPC.syncRunNow,
  IPC.syncRunAll,
  IPC.syncCancel,
  IPC.pipelinePause,
  IPC.pipelineCancelAll,
  IPC.governorSetPaused,
  IPC.governorResumeSource,
  IPC.refreshBackfillStart,
  IPC.refreshBackfillCancel,
  IPC.archiveBackfillStart,
]);

function refuse(senderId: number): void {
  if (besideLibraryOfWindow(senderId) === undefined) return;
  throw userError(
    "This works in Pond's first window. Open this Library there, then try again.",
  );
}

/** Refuses a query that drives the first window's background work when a second window sends it. */
export function refuseQueryInSecondWindow(
  senderId: number,
  name: QueryName,
): void {
  if (FIRST_WINDOW_QUERIES.has(name)) refuse(senderId);
}

/** Refuses a channel that drives the first window's background work when a second window calls it. */
export function refuseChannelInSecondWindow(
  senderId: number,
  channel: string,
): void {
  if (FIRST_WINDOW_CHANNELS.has(channel)) refuse(senderId);
}
