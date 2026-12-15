import { sourceLabel } from "@pond/schema/sources";
import type { QueueSourceGate } from "@shared/queue-contracts";
import { isSourcePaused } from "@/features/downloads/hooks/use-source-gates";
import type { DownloadRow } from "@/features/downloads/lib/status-feed";

export type DownloadTableStatus =
  | "progress"
  | "failed"
  | "complete"
  | "paused"
  | "cancelled"
  | "skipped";

const STATUS_LABELS = {
  progress: "In Progress",
  failed: "Failed",
  complete: "Completed",
  paused: "Paused",
  cancelled: "Canceled",
  skipped: "Skipped",
} satisfies Record<DownloadTableStatus, string>;

function isDownloadWaiting(row: DownloadRow): boolean {
  return (
    row.status === "waiting" ||
    row.status === "parked" ||
    row.status === "blocked" ||
    row.status === "retrying"
  );
}

type SourceGate = QueueSourceGate | null | undefined;

/** Links the user adds still start while the queue is paused, but not while their source is. */
export function isDownloadStopped(
  row: DownloadRow,
  paused: boolean,
  gate?: SourceGate,
): boolean {
  return (
    isDownloadWaiting(row) &&
    (isSourcePaused(gate) || (paused && !row.interactive))
  );
}

export function isDownloadProcessing(row: DownloadRow): boolean {
  return (
    row.op === "ensure_poster" ||
    row.op === "render_text_cover" ||
    row.op === "finalize"
  );
}

export function downloadTableStatus(
  row: DownloadRow,
  paused: boolean,
  gate?: SourceGate,
): DownloadTableStatus {
  if (row.status === "complete") return "complete";
  if (
    row.status === "failed" ||
    row.status === "blocked" ||
    row.status === "dead"
  ) {
    return "failed";
  }
  if (row.status === "cancelled") {
    return "cancelled";
  }
  if (row.status === "skipped") {
    return "skipped";
  }
  if (isDownloadStopped(row, paused, gate)) {
    return "paused";
  }
  return "progress";
}

export function downloadStatusLabel(
  row: DownloadRow,
  paused: boolean,
  gate?: SourceGate,
): string {
  if (isDownloadStopped(row, paused, gate)) return "Paused";
  if (row.status === "waiting") return "Waiting";
  if (row.status === "parked") return `Waiting for ${sourceLabel(row.source)}`;
  if (row.status === "retrying") {
    if (row.nextRunAt === null || row.nextRunAt === undefined) {
      return "Retrying";
    }
    const seconds = Math.max(0, Math.ceil((row.nextRunAt - Date.now()) / 1000));
    if (seconds < 60) {
      return `Retrying in ${seconds}s`;
    }
    const minutes = Math.ceil(seconds / 60);
    if (minutes < 60) return `Retrying in ${minutes}m`;
    return `Retrying in ${Math.ceil(minutes / 60)}h`;
  }
  return STATUS_LABELS[downloadTableStatus(row, paused)];
}
