import {
  FILE_RING_OVERLAY_IPC,
  FileRingOverlayActivateSchema,
  FileRingOverlayDropSchema,
  overlayMenuAction,
} from "../../shared/file-ring-overlay-contracts";
import type { FileRingOverlaySnapshot } from "../../shared/file-ring-overlay-contracts";
import {
  closeFileRingOverlay,
  fileRingOverlayOwnsSender,
  fileRingOverlaySnapshot,
  isFileRingOverlayOpen,
  openFileRingOverlay,
  presentFileRingOverlay,
} from "../core/file-ring-overlay";
import { dropIntoFolder } from "../core/file-ring-overlay/drop";
import type { OverlayDropDeps } from "../core/file-ring-overlay/drop";
import { addSavesToFolder, listFolders } from "../core/folders";
import { importFiles } from "../core/import-files";
import { noteOverlayLibrary } from "../core/overlay-libraries";
import { getPrefs } from "../core/prefs";
import { resolveSaveDrop } from "../core/save-drag-session";
import { querySidebarCounts } from "../core/sidebar-counts";
import { focusedLibrary, inLibraryOf } from "../core/window-library";
import { getDb } from "../db";
import { handleDeepLink } from "../deep-link";
import {
  getMainWindow,
  openLibraryWindow,
  resolveShellHint,
  runLibraryMenuAction,
} from "../window";
import { secondWindows } from "../window-state";
import { safeHandle } from "./helpers";
import { savesImportSourceQueries } from "./queries/saves-import-sources";

/** The Library the ring opened for: the one whose window was focused last. A drop is filed there. */
let openedFor: string | null = null;

/** What the ring shows, read from the Library whose window was focused last. */
export function loadFileRingSnapshot(): Promise<FileRingOverlaySnapshot> {
  openedFor = focusedLibrary();
  noteOverlayLibrary("fileRing", openedFor);
  return inLibraryOf(openedFor, loadSnapshot);
}

async function loadSnapshot(): Promise<FileRingOverlaySnapshot> {
  const [prefs, folders, db, shell] = await Promise.all([
    getPrefs(),
    listFolders(),
    getDb(),
    resolveShellHint(),
  ]);
  const recentIds = prefs.saveRecents.entries.map((entry) => entry.saveId);
  return {
    items: prefs.fileRing.items,
    folders: folders.map((folder) => {
      const view = prefs.folderViews[folder.id];
      return {
        id: folder.id,
        name: folder.name,
        color: folder.color,
        sortOrder: folder.sortOrder,
        icon: view?.icon,
        quickAccess: view?.quickAccess,
        quickAccessOrder: view?.quickAccessOrder,
      };
    }),
    counts: querySidebarCounts(db, [], recentIds).folders,
    shell,
  };
}

async function openFileRing(): Promise<void> {
  /** The overlay window belongs to the app, so only its contents are read inside the Library. */
  await openFileRingOverlay(await loadFileRingSnapshot());
}

export async function toggleFileRing(): Promise<void> {
  if (isFileRingOverlayOpen()) closeFileRingOverlay();
  else await openFileRing();
}

const DROP_DEPS: OverlayDropDeps = {
  hasFolder: async (id) =>
    (await listFolders()).some((folder) => folder.id === id),
  saveIdFor: (path) => resolveSaveDrop([path])[0] ?? null,
  addSaves: async (folderId, ids) => {
    await addSavesToFolder(folderId, ids);
  },
  importFiles: async (paths, folderId) => {
    const result = await importFiles({ paths, folderIds: [folderId] });
    return result.ok
      ? { ids: result.ids, failed: result.failedPaths?.length ?? 0 }
      : { ids: [], failed: paths.length };
  },
  quickAdd: async (url, folderId) =>
    (await savesImportSourceQueries["saves.quickAdd"]({ url, folderId })).ok,
};

function assertOwner(id: number): void {
  if (!fileRingOverlayOwnsSender(id)) throw new Error("Not the File To ring");
}

export function registerFileRingOverlayIpc(): void {
  safeHandle(FILE_RING_OVERLAY_IPC.open, () => openFileRing());
  safeHandle(FILE_RING_OVERLAY_IPC.ready, (event) => {
    assertOwner(event.sender.id);
    return fileRingOverlaySnapshot();
  });
  safeHandle(FILE_RING_OVERLAY_IPC.present, (event) => {
    assertOwner(event.sender.id);
    presentFileRingOverlay();
  });
  safeHandle(FILE_RING_OVERLAY_IPC.activate, async (event, raw) => {
    assertOwner(event.sender.id);
    const target = FileRingOverlayActivateSchema.parse(raw);
    closeFileRingOverlay();
    if (target.kind === "folder") {
      const link = `pond://folder/${encodeURIComponent(target.folderId)}`;
      /** The Folder is one of the Library the ring opened for, so that Library's window opens it. */
      const second =
        openedFor === null ? null : (secondWindows.get(openedFor) ?? null);
      if (openedFor !== null) {
        /** A link kept for a page still loading would be handed to the first window. */
        if (
          second &&
          !second.isDestroyed() &&
          !second.webContents.isLoading()
        ) {
          handleDeepLink(link, second);
        }
        return;
      }
      if (handleDeepLink(link, getMainWindow()) === "library") {
        await openLibraryWindow();
      }
      return;
    }
    const id = overlayMenuAction(target.action);
    if (id) await runLibraryMenuAction(id);
  });
  safeHandle(FILE_RING_OVERLAY_IPC.drop, (event, raw) => {
    assertOwner(event.sender.id);
    return inLibraryOf(openedFor, () =>
      dropIntoFolder(FileRingOverlayDropSchema.parse(raw), DROP_DEPS),
    );
  });
  safeHandle(FILE_RING_OVERLAY_IPC.dismiss, (event) => {
    assertOwner(event.sender.id);
    closeFileRingOverlay();
  });
}
