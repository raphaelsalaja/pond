import type { QueryClient } from "@tanstack/react-query";
import type { DownloadHealthRow } from "@/features/downloads/health";
import { rescanLibrary, runNewAction } from "@/features/library/maintenance";
import { getAppHistory } from "@/shared/lib/app-router";
import { formatPlural } from "@/shared/lib/format";
import { openSettings } from "@/shared/lib/open-settings";
import type { HealthCategoryId, HealthEntry } from "./categories";
import {
  downloadVideos,
  inBackground,
  recheckSaves,
  refreshSaves,
  repairSaves,
  retryDownloads,
  retryPosters,
  retryProcessing,
} from "./use-library-health";

export interface HealthAction {
  id: string;
  label: string;
  /** The label with its count, for a button that acts on several Saves at once. */
  bulkLabel: string;
  count: number;
  primary: boolean;
  /** Leaves Settings, so the drill-down closes first. */
  navigates: boolean;
  /** Acts on the whole library at once, so it never appears on a single Save. */
  bulkOnly: boolean;
  run: () => void | Promise<void>;
}

const SAVES = { one: "Save", other: "Saves" };

/** Puts the count where the verb reads naturally: "Move 2 Saves to Trash", "Repair 1 Save". */
function bulkLabel(label: string, count: number): string {
  const saves = formatPlural(count, SAVES);
  switch (label) {
    case "Move to Trash":
      return `Move ${saves} to Trash`;
    case "Download Video":
      return `Download ${count === 1 ? "Video" : "Videos"} for ${saves}`;
    default:
      return `${label} ${saves}`;
  }
}

function ids(entries: ReadonlyArray<HealthEntry>): Array<string> {
  return [...new Set(entries.map((entry) => entry.saveId))];
}

export function healthActions(
  category: HealthCategoryId,
  entries: ReadonlyArray<HealthEntry>,
  context: { qc: QueryClient; downloads: ReadonlyArray<DownloadHealthRow> },
): Array<HealthAction> {
  const { qc, downloads } = context;
  const action = (
    id: string,
    label: string,
    targets: ReadonlyArray<HealthEntry>,
    run: HealthAction["run"],
    options: {
      primary?: boolean;
      navigates?: boolean;
      bulkOnly?: boolean;
    } = {},
  ): Array<HealthAction> =>
    targets.length === 0
      ? []
      : [
          {
            id,
            label,
            bulkLabel:
              options.navigates || options.bulkOnly
                ? label
                : bulkLabel(label, ids(targets).length),
            count: ids(targets).length,
            primary: options.primary ?? false,
            navigates: options.navigates ?? false,
            bulkOnly: options.bulkOnly ?? false,
            run,
          },
        ];
  switch (category) {
    case "originals":
    case "previews":
    case "records":
    case "file-names":
    case "duplicates": {
      const repairable = entries.filter((entry) => entry.repair !== null);
      const kind = repairable[0]?.repair;
      return [
        ...(kind
          ? action(
              "repair",
              category === "duplicates" || kind === "invalid-content"
                ? "Move to Trash"
                : "Repair",
              repairable,
              () => repairSaves(qc, category, kind, ids(repairable)),
              { primary: true },
            )
          : []),
        ...action("recheck", "Recheck", entries, () =>
          recheckSaves(qc, ids(entries)),
        ),
      ];
    }
    case "index":
      return action(
        "rescan",
        "Rescan Library",
        entries.filter((entry) => entry.resolution === "repair"),
        () => inBackground("index", () => runNewAction(rescanLibrary)),
        { primary: true, bulkOnly: true },
      );
    case "posters": {
      const failed = entries.filter((entry) => entry.status === "failed");
      return [
        ...action(
          "retry",
          "Retry",
          failed,
          () => retryPosters(qc, ids(failed)),
          { primary: true },
        ),
        ...action("recheck", "Recheck", entries, () =>
          recheckSaves(qc, ids(entries)),
        ),
      ];
    }
    case "processing":
      return [
        ...action("retry", "Retry All", entries, retryProcessing, {
          primary: true,
          bulkOnly: true,
        }),
        ...action(
          "open-processing",
          "Open Processing",
          entries,
          () => openSettings("processing"),
          { navigates: true },
        ),
      ];
    case "downloads": {
      const videos = entries.filter((entry) => entry.resolution === "download");
      const retryable = entries.filter((entry) => entry.resolution === "retry");
      const partial = entries.filter((entry) => entry.resolution === "refresh");
      return [
        ...action(
          "download-video",
          "Download Video",
          videos,
          () => downloadVideos(qc, ids(videos)),
          { primary: true },
        ),
        ...action(
          "retry",
          "Retry",
          retryable,
          () => retryDownloads(downloads, ids(retryable)),
          { primary: videos.length === 0 },
        ),
        ...action(
          "refresh",
          "Refresh",
          partial,
          () => refreshSaves(qc, ids(partial)),
          { primary: videos.length === 0 && retryable.length === 0 },
        ),
        ...action(
          "open-downloads",
          "Open Downloads",
          entries,
          () => {
            getAppHistory()?.push("/downloads");
          },
          { navigates: true },
        ),
      ];
    }
  }
}
