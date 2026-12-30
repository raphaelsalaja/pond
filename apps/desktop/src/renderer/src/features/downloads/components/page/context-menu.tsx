import {
  IconArrowRotateClockwise,
  IconArrowUpRight,
  IconBan,
  IconCircleXmark,
  IconCopy,
  IconGlobe,
  IconLink2,
  IconMediaPause,
  IconMediaPlay,
  IconRefresh,
  IconTrashXmark,
  IconWindowShare,
  IconXmark,
} from "@pond/icons";
import type { Source } from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import type { MenuItemSpec } from "@pond/ui";
import { useDataTable } from "@pond/ui/data-table";
import type { ReactElement } from "react";
import {
  canCancelDownload,
  cancelDownloadRows,
  canRefreshDownload,
  canResumeDownload,
  canRetryDownload,
  canSkipDownload,
  canTrashDownload,
  hasWebLink,
  refreshDownloadRows,
  resumeDownloadRows,
  retryDownloadRows,
  skipDownloadRows,
  trashDownloadRows,
} from "@/features/downloads/components/lib/actions";
import { useSourcePause } from "@/features/downloads/hooks/use-source-gates";
import type { SourcePause } from "@/features/downloads/hooks/use-source-gates";
import { statusFeed } from "@/features/downloads/lib/status-feed";
import type { DownloadRow } from "@/features/downloads/lib/status-feed";
import { humanizeError } from "@/features/downloads/lib/status-feed/queue";
import { downloadsSelection } from "@/features/downloads/state/downloads-selection";
import { copyPondLinks } from "@/features/saves";
import { openSave } from "@/features/saves/navigation";
import { SpecContextMenu } from "@/shared/components/spec-context-menu";
import { notify } from "@/shared/lib/toast";
import type { DownloadViewRow } from "./columns";

export function openDownloadSave(row: DownloadRow): void {
  if (row.status === "complete") openSave(row.saveId);
}

function copyText(text: string, title: string): void {
  void window.pond
    .query("clipboard.writeText", { text })
    .then(() => notify({ id: "copy-download", title }));
}

function openLink(url: string): void {
  void window.pond.openExternal(url).then((result) => {
    if (result.ok) return;
    statusFeed.error(
      "Open link",
      "Couldn't open the link. Copy it and paste it into your browser.",
    );
  });
}

function downloadErrorText(row: DownloadRow): string {
  const error = row.error?.trim();
  if (error) return error;
  return row.lastError?.trim() ? humanizeError(row.lastError) : "";
}

function menuTargets(row: DownloadRow): ReadonlyArray<DownloadRow> {
  const selected = downloadsSelection.snapshot();
  return selected.some((item) => item.id === row.id) ? selected : [row];
}

/** Offered when every row comes from one source that has work left or is already paused. */
function sourcePauseItem(
  rows: ReadonlyArray<DownloadRow>,
  pause: SourcePause,
): MenuItemSpec {
  const sources = new Set<Source>(rows.map((row) => row.source));
  const [source] = sources;
  if (source === undefined || sources.size > 1) {
    return { label: "Pause Source", hidden: true };
  }
  const paused = pause.paused().includes(source);
  return {
    label: `${paused ? "Resume" : "Pause"} ${sourceLabel(source)}`,
    icon: paused ? <IconMediaPlay /> : <IconMediaPause />,
    hidden: !paused && !rows.some(canCancelDownload),
    onClick: () => void pause.set(source, !paused),
  };
}

export function buildDownloadMenuItems(
  rows: ReadonlyArray<DownloadRow>,
  sourcePause: SourcePause,
): Array<MenuItemSpec> {
  const plural = rows.length > 1;
  const single = plural ? undefined : rows[0];
  const url = single?.url.trim() ?? "";
  const urls = rows.flatMap((row) => {
    const trimmed = row.url.trim();
    return trimmed ? [trimmed] : [];
  });
  const completedIds = rows.flatMap((row) =>
    row.status === "complete" ? [row.saveId] : [],
  );
  const error = single ? downloadErrorText(single) : "";
  const retryable = rows.some(canRetryDownload);
  const resumable = rows.some(canResumeDownload);
  const cancellable = rows.some(canCancelDownload);
  const skippable = rows.some(canSkipDownload);
  const trashable = rows.some(canTrashDownload);
  return [
    {
      label: "Open Save",
      icon: <IconWindowShare />,
      hidden: single?.status !== "complete",
      onClick: () => {
        if (single) openDownloadSave(single);
      },
    },
    { type: "separator" },
    {
      label: plural ? "Retry Selected" : "Retry Download",
      icon: <IconArrowRotateClockwise />,
      disabled: !retryable,
      onClick: () => void retryDownloadRows(rows),
    },
    {
      label: "Refresh from Source",
      icon: <IconRefresh />,
      hidden: !rows.some(canRefreshDownload),
      onClick: () => void refreshDownloadRows(rows),
    },
    {
      label: plural ? "Resume Selected" : "Resume Download",
      icon: <IconMediaPlay />,
      disabled: !resumable,
      onClick: () => void resumeDownloadRows(rows),
    },
    {
      label: plural ? "Cancel Selected" : "Cancel Download",
      icon: <IconXmark />,
      disabled: !cancellable,
      onClick: () => void cancelDownloadRows(rows),
    },
    {
      label: plural ? "Skip Selected" : "Skip Download",
      icon: <IconBan />,
      disabled: !skippable,
      onClick: () => void skipDownloadRows(rows),
    },
    { type: "separator" },
    sourcePauseItem(rows, sourcePause),
    { type: "separator" },
    {
      label: "Open Link",
      icon: <IconArrowUpRight />,
      hidden: !single || !hasWebLink(single),
      onClick: () => openLink(url),
    },
    {
      label: urls.length > 1 ? "Copy Links" : "Copy Link",
      icon: <IconGlobe />,
      hidden: urls.length === 0,
      onClick: () =>
        copyText(
          urls.join("\n"),
          urls.length > 1 ? "Links copied" : "Link copied",
        ),
    },
    {
      label: "Copy Pond Link",
      icon: <IconLink2 />,
      hidden: completedIds.length === 0,
      onClick: () => copyPondLinks(completedIds),
    },
    {
      label: "Copy Error",
      icon: <IconCopy />,
      hidden: !error,
      onClick: () => copyText(error, "Error copied"),
    },
    { type: "separator" },
    {
      label: plural ? "Move Selected to Trash" : "Move to Trash",
      icon: <IconTrashXmark />,
      variant: "destructive",
      disabled: !trashable,
      onClick: () => void trashDownloadRows(rows),
    },
    { type: "separator" },
    {
      label: "Clear Selection",
      icon: <IconCircleXmark />,
      onClick: () => downloadsSelection.clear(),
    },
  ];
}

export function DownloadContextMenu({
  row,
  children,
}: {
  row: DownloadViewRow;
  children: ReactElement;
}) {
  const { actions, selectionStore } = useDataTable<DownloadViewRow>();
  const sourcePause = useSourcePause();
  return (
    <SpecContextMenu
      onOpen={() => {
        if (selectionStore.state.selectedIds.has(row.id)) return;
        actions.replaceSelection([row.id]);
        downloadsSelection.set([row]);
      }}
      buildItems={() => buildDownloadMenuItems(menuTargets(row), sourcePause)}
    >
      {children}
    </SpecContextMenu>
  );
}
