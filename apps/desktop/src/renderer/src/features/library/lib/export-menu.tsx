import {
  IconArchive,
  IconArchiveExport,
  IconFileExport,
  IconFileZip,
  IconGlobe,
  IconLink2,
  IconTableDownload,
} from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import {
  exportSelectionCsv,
  exportSelectionFiles,
  exportSelectionSharePage,
} from "@/features/saves";
import { shareSaves } from "@/features/share-links";
import type { ShareSubject } from "@/features/share-links";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";

/** What the Export submenu of a Folder or Smart Folder runs. */
export interface ExportMenuActions {
  onExportFiles: () => void;
  onExportFilesZip: () => void;
  onExportCsv: () => void;
  onExportEaglePackage: () => void;
  onExportPackage: () => void;
  onExportSharePage: () => void;
  onCreateShareLink: () => void;
}

/** The export items shared by Folders and Smart Folders, in menu order. */
export function exportMenuItems(a: ExportMenuActions): Array<MenuItemSpec> {
  return [
    {
      label: "Export Files",
      icon: <IconFileExport />,
      keywords: "files",
      onClick: a.onExportFiles,
    },
    {
      label: "Export Files as ZIP",
      icon: <IconFileZip />,
      keywords: "files zip archive compress",
      onClick: a.onExportFilesZip,
    },
    {
      label: "Export to CSV",
      icon: <IconTableDownload />,
      keywords: "csv",
      onClick: a.onExportCsv,
    },
    {
      label: "Export Eagle Package",
      icon: <IconArchive />,
      keywords: "eagle package",
      onClick: a.onExportEaglePackage,
    },
    {
      label: "Export Pond Package",
      icon: <IconArchiveExport />,
      keywords: "package",
      onClick: a.onExportPackage,
    },
    {
      label: "Export Share Page",
      icon: <IconGlobe />,
      keywords: "share page web html site browser",
      onClick: a.onExportSharePage,
    },
    {
      label: "Create Share Link",
      icon: <IconLink2 />,
      keywords: "share link public publish url",
      onClick: a.onCreateShareLink,
    },
  ];
}

const EXPORT_TOAST = "save-set-export";

function reportFailure(result: { ok: boolean; message: string }): void {
  if (!result.ok) notify({ id: EXPORT_TOAST, title: result.message });
}

export async function exportSavesPackage(
  ids: ReadonlyArray<string>,
): Promise<void> {
  const result = await window.pond.query("saves.exportPackage", {
    ids: [...ids],
  });
  if (result.ok) {
    notify({ id: EXPORT_TOAST, title: "Pond package exported" });
  } else if (result.reason !== "cancelled") {
    notify({
      id: EXPORT_TOAST,
      title: result.error || "Couldn't export package.",
    });
  }
}

export async function exportSavesEaglePackage(
  ids: ReadonlyArray<string>,
): Promise<void> {
  const result = await window.pond.query("saves.exportEaglePackage", {
    ids: [...ids],
  });
  if (result.ok) {
    notify({ id: EXPORT_TOAST, title: "Eagle package exported" });
  } else if (result.reason !== "cancelled") {
    notify({
      id: EXPORT_TOAST,
      title: result.error || "Couldn't export Eagle package.",
    });
  }
}

/** A Smart Folder, Group, or Saved View, and the Saves it matches right now. */
export interface SavedViewExportSource {
  id: string;
  /** What the Share Link confirm dialog names, e.g. the Smart Folder Moodboard. */
  subject: ShareSubject;
  /** Shown when it matches no Saves. */
  emptyTitle: string;
  saveIds: () => Promise<Array<string>>;
}

/**
 * The Export submenu's actions for a Smart Folder: each one runs on the Saves the Smart Folder
 * matches when it's chosen. The Share Page takes the Smart Folder's name, and its Share Link
 * stays the same address when you create it again.
 */
export function savedViewExportActions(
  source: SavedViewExportSource,
): ExportMenuActions {
  const withSaves =
    (run: (ids: Array<string>) => Promise<void>) => (): void => {
      void (async () => {
        try {
          const ids = await source.saveIds();
          if (ids.length === 0) {
            notify({ id: EXPORT_TOAST, title: source.emptyTitle });
            return;
          }
          await run(ids);
        } catch (error) {
          notify({
            id: EXPORT_TOAST,
            title: "Couldn't export Saves",
            description: errorCopy(error, "Try again."),
          });
        }
      })();
    };
  return {
    onExportFiles: withSaves(async (ids) =>
      reportFailure(await exportSelectionFiles(ids)),
    ),
    onExportFilesZip: withSaves(async (ids) =>
      reportFailure(await exportSelectionFiles(ids, { zip: true })),
    ),
    onExportCsv: withSaves(async (ids) =>
      reportFailure(await exportSelectionCsv(ids)),
    ),
    onExportEaglePackage: withSaves(exportSavesEaglePackage),
    onExportPackage: withSaves(exportSavesPackage),
    onExportSharePage: withSaves(async (ids) => {
      await exportSelectionSharePage(ids, { savedViewId: source.id });
    }),
    onCreateShareLink: withSaves((ids) =>
      shareSaves(ids, { savedViewId: source.id, subject: source.subject }),
    ),
  };
}
