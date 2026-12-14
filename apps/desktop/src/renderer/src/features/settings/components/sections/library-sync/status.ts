import type {
  LibrarySyncProgress,
  LibrarySyncStatus,
} from "@shared/library-sync-contracts";
import { formatNumber, formatPlural } from "@/shared/lib/format";
import { THIS_DEVICE } from "@/shared/lib/platform";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";

export function progressLine(progress: LibrarySyncProgress): string {
  const files = formatPlural(progress.total, { one: "file", other: "files" });
  const verb = progress.phase === "sending" ? "Sending" : "Receiving";
  return `${verb} ${formatNumber(progress.done)} of ${files}`;
}

function lastSynced(status: LibrarySyncStatus): string {
  return status.lastSyncedAt
    ? `Synced ${relativeTimeFromMs(status.lastSyncedAt)}.`
    : "Not synced yet.";
}

interface StatusCopy {
  title: string;
  line: string;
  error?: boolean;
}

/** The status card's title and line for each state sync can be in. */
export function statusCopy(status: LibrarySyncStatus): StatusCopy {
  switch (status.state) {
    case "off":
      return {
        title: "Sync Is Off",
        line: `This Library stays on ${THIS_DEVICE}.`,
      };
    case "syncing":
      return {
        title: "Syncing",
        line: status.progress
          ? progressLine(status.progress)
          : "Checking for changes",
      };
    case "idle":
      return { title: "Synced", line: lastSynced(status) };
    case "paused":
      return {
        title: "Sync Is Paused",
        line: "Changes wait here until you resume.",
      };
    case "offline":
      return {
        title: "Waiting for a Connection",
        line: `${lastSynced(status)} Sync resumes once ${THIS_DEVICE} is online.`,
      };
    case "error":
      return {
        title: "Couldn't Sync",
        line: `${status.error ?? "The bucket didn't answer."} Pond tries again in a few minutes.`,
        error: true,
      };
    case "blocked":
      return status.blockedBy === "copy"
        ? {
            title: "Sync Is Off for This Copy",
            line: "Another folder on this computer syncs this Library. Open that one instead.",
            error: true,
          }
        : {
            title: `This Library Is in ${status.blockedBy ?? "a Cloud Drive"}`,
            line: `${status.blockedBy ?? "That drive"} already syncs it. Move the Library out of it to use Sync.`,
            error: true,
          };
  }
}
