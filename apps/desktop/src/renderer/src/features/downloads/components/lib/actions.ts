import { z } from "zod";
import { statusBucket, statusFeed } from "@/features/downloads/lib/status-feed";
import type { DownloadRow } from "@/features/downloads/lib/status-feed";
import { downloadsSelection } from "@/features/downloads/state/downloads-selection";
import {
  invalidatePendingSaveHydration,
  pool,
  reloadSaves,
  trashSaves,
} from "@/features/saves/pool";
import { emitFeedback } from "@/shared/lib/sounds";
import { notify } from "@/shared/lib/toast";

const RetryResultSchema = z.object({ ok: z.boolean(), requeued: z.number() });
const ResumeResultSchema = z.object({ ok: z.boolean(), resumed: z.number() });
const SkipResultSchema = z.object({ ok: z.boolean(), skipped: z.number() });
const CancelResultSchema = z.object({ ok: z.boolean(), cancelled: z.number() });
const ClearUnfinishedResultSchema = z.object({
  changed: z.number().int().nonnegative(),
  ids: z.array(z.string()),
});
type ClearUnfinishedResult = z.infer<typeof ClearUnfinishedResultSchema>;

export function canSkipDownload(row: DownloadRow): boolean {
  return row.live && row.status !== "complete" && row.status !== "skipped";
}

export function canTrashDownload(row: DownloadRow): boolean {
  return row.live && row.status !== "complete";
}

export function canCancelDownload(row: DownloadRow): boolean {
  const bucket = statusBucket(row.status);
  return row.live && (bucket === "active" || bucket === "waiting");
}

export function canRetryDownload(row: DownloadRow): boolean {
  return row.status === "failed" || row.status === "dead";
}

const WEB_LINK = /^https?:\/\//i;

export function hasWebLink(row: DownloadRow): boolean {
  return WEB_LINK.test(row.url.trim());
}

/** A failed download can keep asking for a media address the page no longer serves; only a new harvest finds the current one. */
export function canRefreshDownload(row: DownloadRow): boolean {
  return canRetryDownload(row) && hasWebLink(row);
}

export function canResumeDownload(row: DownloadRow): boolean {
  return row.live && (row.status === "cancelled" || row.status === "skipped");
}

function uniqueSaveIds(
  rows: ReadonlyArray<DownloadRow>,
  include: (row: DownloadRow) => boolean,
): Array<string> {
  return [
    ...new Set(rows.flatMap((row) => (include(row) ? [row.saveId] : []))),
  ];
}

export async function retryDownloadRows(
  rows: ReadonlyArray<DownloadRow>,
): Promise<boolean> {
  const ids = uniqueSaveIds(rows, canRetryDownload);
  if (ids.length === 0) return false;
  try {
    const result = RetryResultSchema.parse(
      await window.pond.query("saves.retryFailed", { ids }),
    );
    if (!result.ok || result.requeued === 0) throw new Error("retry failed");
    downloadsSelection.clear();
    return true;
  } catch {
    statusFeed.error("Retry failed items", "Couldn't retry failed items.");
    return false;
  }
}

type RefreshSave = (id: string) => Promise<{ ok: boolean }>;

/** Harvests each failed Save again and keeps the files it already stored. */
export async function refreshDownloadRows(
  rows: ReadonlyArray<DownloadRow>,
  refresh: RefreshSave = (id) => window.pond.refreshSave(id),
): Promise<boolean> {
  const ids = uniqueSaveIds(rows, canRefreshDownload);
  if (ids.length === 0) return false;
  let failed = 0;
  for (const id of ids) {
    const refreshed = await refresh(id)
      .then((result) => result.ok)
      .catch(() => false);
    if (!refreshed) failed += 1;
  }
  if (failed > 0) {
    statusFeed.error(
      "Refresh from source",
      failed === ids.length
        ? "Couldn't refresh from source. Try again."
        : `Couldn't refresh ${failed} of ${ids.length} downloads from source. Try again.`,
    );
  }
  if (failed === ids.length) return false;
  downloadsSelection.clear();
  return true;
}

export async function resumeDownloadRows(
  rows: ReadonlyArray<DownloadRow>,
): Promise<boolean> {
  const ids = uniqueSaveIds(rows, canResumeDownload);
  if (ids.length === 0) return false;
  try {
    const result = ResumeResultSchema.parse(
      await window.pond.query("saves.resumeIngest", { ids }),
    );
    if (!result.ok || result.resumed === 0) throw new Error("resume failed");
    downloadsSelection.clear();
    return true;
  } catch {
    statusFeed.error(
      "Resume downloads",
      "Couldn't resume these downloads. Try again.",
    );
    return false;
  }
}

export async function cancelDownloadRows(
  rows: ReadonlyArray<DownloadRow>,
): Promise<boolean> {
  const ids = uniqueSaveIds(rows, canCancelDownload);
  if (ids.length === 0) return false;
  try {
    const result = CancelResultSchema.parse(
      await window.pond.pipelineCancelSaves(ids),
    );
    if (!result.ok) throw new Error("cancel failed");
    downloadsSelection.clear();
    return result.cancelled > 0;
  } catch {
    statusFeed.error(
      "Cancel downloads",
      "Couldn't cancel these downloads. Try again.",
    );
    return false;
  }
}

export async function skipDownloadRows(
  rows: ReadonlyArray<DownloadRow>,
): Promise<boolean> {
  const ids = uniqueSaveIds(rows, canSkipDownload);
  if (ids.length === 0) return false;
  try {
    const result = SkipResultSchema.parse(
      await window.pond.query("saves.skipIngest", { ids }),
    );
    if (!result.ok || result.skipped === 0) throw new Error("skip failed");
    downloadsSelection.clear();
    return true;
  } catch {
    statusFeed.error(
      "Skip downloads",
      "Couldn't skip these downloads. Try again.",
    );
    return false;
  }
}

interface TrashNotificationDependencies {
  notify: typeof notify;
  undo: () => Promise<{ ok: boolean }>;
  undoFailed?: () => void;
}

interface TrashDownloadDependencies extends TrashNotificationDependencies {
  trash: typeof trashSaves;
}

interface ClearUnfinishedDependencies extends TrashNotificationDependencies {
  clear: () => Promise<ClearUnfinishedResult>;
  invalidate: (ids: ReadonlyArray<string>) => void;
  reconcile: (ids: ReadonlyArray<string>) => void;
  reload: (ids: ReadonlyArray<string>) => Promise<void>;
}

const TRASH_DOWNLOAD_DEPENDENCIES: TrashDownloadDependencies = {
  trash: trashSaves,
  notify,
  undo: () => window.pond.undo(),
};

const CLEAR_UNFINISHED_DEPENDENCIES: ClearUnfinishedDependencies = {
  notify,
  undo: () => window.pond.undo(),
  clear: async () =>
    ClearUnfinishedResultSchema.parse(
      await window.pond.query("downloads.clearUnfinished", {}),
    ),
  invalidate: invalidatePendingSaveHydration,
  reload: reloadSaves,
  reconcile: (ids) => {
    const deletedAt = Date.now();
    for (const id of ids) {
      const save = pool.get(id);
      if (save) pool.upsert({ ...save, deletedAt });
    }
    emitFeedback("saveDeletion");
  },
};

function reportUndoFailure(): void {
  statusFeed.error(
    "Undo move to Trash",
    "Couldn't restore these downloads. Try again.",
  );
}

function notifyTrashedDownloads(
  changed: number,
  dependencies: TrashNotificationDependencies,
  afterUndo?: () => Promise<void>,
): void {
  downloadsSelection.clear();
  const undoFailed = dependencies.undoFailed ?? reportUndoFailure;
  dependencies.notify({
    id: "trash-downloads",
    title:
      changed === 1
        ? "Moved download to Trash"
        : `Moved ${changed} downloads to Trash`,
    action: {
      label: "Undo",
      onClick: () => {
        void dependencies
          .undo()
          .then(async (result) => {
            if (!result.ok) {
              undoFailed();
              return;
            }
            await afterUndo?.();
          })
          .catch(undoFailed);
      },
    },
  });
}

async function trashDownloadIds(
  ids: ReadonlyArray<string>,
  dependencies: TrashDownloadDependencies,
): Promise<boolean> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return false;
  try {
    const { changed } = await dependencies.trash(uniqueIds);
    if (changed === 0) return false;
    notifyTrashedDownloads(changed, dependencies);
    return true;
  } catch {
    statusFeed.error(
      "Move to Trash",
      "Couldn't move these downloads to Trash. Try again.",
    );
    return false;
  }
}

export async function clearUnfinishedDownloads(
  dependencies = CLEAR_UNFINISHED_DEPENDENCIES,
): Promise<boolean> {
  try {
    const result = await dependencies.clear();
    if (result.changed === 0) return false;
    dependencies.invalidate(result.ids);
    dependencies.reconcile(result.ids);
    notifyTrashedDownloads(result.changed, dependencies, async () => {
      dependencies.invalidate(result.ids);
      await dependencies.reload(result.ids);
    });
    return true;
  } catch {
    statusFeed.error(
      "Move to Trash",
      "Couldn't move these downloads to Trash. Try again.",
    );
    return false;
  }
}

export function trashDownloadRows(
  rows: ReadonlyArray<DownloadRow>,
  dependencies = TRASH_DOWNLOAD_DEPENDENCIES,
): Promise<boolean> {
  return trashDownloadIds(uniqueSaveIds(rows, canTrashDownload), dependencies);
}
