import { extname } from "node:path";
import log from "electron-log/main.js";
import { IPC } from "../shared/constants";
import type { OpenFilesPayload } from "../shared/open-files-contracts";
import type { LibrarySavePath } from "./core/open-file-routing";
import { inShownLibrary } from "./core/open-library";
import { savesRoot, trashRoot } from "./paths";

let pendingPaths: Array<string> = [];

interface OpenFilesWindow {
  isDestroyed(): boolean;
  webContents: {
    isLoading(): boolean;
    send(channel: string, payload: OpenFilesPayload): void;
    once(event: "did-finish-load", listener: () => void): void;
  };
}

interface FlushOpenFilesDeps {
  openLibraryWindow: () => Promise<void>;
  getMainWindow: () => OpenFilesWindow | null;
  locateSave?: (path: string) => LibrarySavePath | null;
  openMarkdown?: (path: string) => Promise<{ id: string; duplicate: boolean }>;
  logFailure?: (path: string, error: string) => void;
}

export function queueOpenFile(path: string): void {
  pendingPaths.push(path);
}

/** Finder emits one open-file per item; Markdown resolves to existing or new Saves while other files keep the renderer import path. */
export async function flushOpenFiles(deps: FlushOpenFilesDeps): Promise<void> {
  /** @todo Open a .pond Library instead of skipping it once the Dock can switch Libraries. */
  const paths = pendingPaths.filter(
    (path) => extname(path).toLowerCase() !== ".pond",
  );
  pendingPaths = [];
  if (paths.length === 0) return;
  await deps.openLibraryWindow();

  /** Routing stays out of the startup graph because most launches never open files. */
  const [{ isMarkdownOpenPath, saveIdFromLibraryPath }, { openMarkdownFile }] =
    await Promise.all([
      import("./core/open-file-routing"),
      import("./core/open-file-markdown"),
    ]);
  const locateSave =
    deps.locateSave ??
    ((path: string) => saveIdFromLibraryPath(path, savesRoot(), trashRoot()));
  const openMarkdown = deps.openMarkdown ?? openMarkdownFile;
  const logFailure =
    deps.logFailure ??
    ((path: string, error: string) =>
      log.warn("[pond] open-file markdown failed", path, error));
  const payload: OpenFilesPayload = { importPaths: [], failedMarkdown: 0 };

  for (const path of paths) {
    const internal = locateSave(path);
    if (internal) {
      payload.open ??= { id: internal.id };
      continue;
    }
    if (isMarkdownOpenPath(path)) {
      try {
        /** The file becomes a Save in the Library the window shows, whichever opens while it is written. */
        const opened = await inShownLibrary(() => openMarkdown(path));
        payload.open ??= {
          id: opened.id,
          existingDuplicate: opened.duplicate || undefined,
        };
      } catch (error) {
        payload.failedMarkdown = (payload.failedMarkdown ?? 0) + 1;
        logFailure(path, String(error));
      }
      continue;
    }
    payload.importPaths.push(path);
  }

  const win = deps.getMainWindow();
  if (!win || win.isDestroyed()) return;
  const send = () => win.webContents.send(IPC.openFiles, payload);
  /** A window that is still loading cannot receive IPC. */
  if (win.webContents.isLoading()) {
    win.webContents.once("did-finish-load", send);
  } else {
    send();
  }
}
