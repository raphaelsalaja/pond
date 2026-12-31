import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { closeLibraryBeside, openLibraryBeside } from "../database/lifecycle";
import { besideLibrary } from "../db";
import { readLibraryId, readOrCreateLibraryId } from "../lib/library-id";
import { isSamePath, normalizeLibraryPath } from "../lib/path-identity";
import {
  besideLibraryOfWindow,
  noteLibraryWindowFocused,
  showLibraryInWindow,
} from "../lib/window-libraries";
import { libraryPaths } from "../paths";
import { mutationsSettled } from "./executor";
import { isLibraryBackup } from "./library-backup";
import { inLibraryBeside } from "./open-library";
import { recordRecentLibrary } from "./recent-libraries";

/** As much of a window as showing a Library in it needs. */
export interface LibraryWindow {
  isDestroyed: () => boolean;
  isMinimized: () => boolean;
  restore: () => void;
  show: () => void;
  focus: () => void;
  close: () => void;
  webContents: { id: number; reload: () => void };
}

export type LibraryWindowResult =
  | { ok: true; path: string }
  | { ok: false; error: string };

interface LibraryWindowsDeps<Window extends LibraryWindow> {
  appData: () => string;
  /** The folder of the Library the first window shows. */
  shownRoot: () => string;
  /** The windows that show a Library open beside the first window's, by that Library's id. */
  windows: Map<string, Window>;
  openWindow: (
    libraryId: string,
    onClosed: (libraryId: string) => Promise<void>,
  ) => Promise<Window>;
  showFirstWindow: () => void;
  /** Fetches what the index is built from when the folder keeps its files in the cloud. */
  download: (root: string) => Promise<void>;
  /** Brings the index up to date with the folder. Runs inside the Library. */
  scan: () => Promise<void>;
  closePreviews: (libraryId: string) => void;
  /** Whether the app is quitting, when the windows that close are still to come back. */
  quitting: () => boolean;
  warn: (message: string, cause: unknown) => void;
}

const RememberedSchema = z.object({ paths: z.array(z.string()) });

const IN_USE = "This Library is in use by another copy of Pond.";

function present(window: LibraryWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

const UNOPENED = "Couldn't open that library.";

/**
 * The windows that show a second Library. Each Library has one window at most: asking for
 * one that is on screen brings its window forward. The callers run these one at a time,
 * through the queue every change of the open Library goes through.
 */
export function createLibraryWindows<Window extends LibraryWindow>(
  deps: LibraryWindowsDeps<Window>,
) {
  const rememberedFile = () => join(deps.appData(), "library-windows.json");
  /** The Libraries whose window is on its way, by folder. */
  const opening = new Map<string, Promise<LibraryWindowResult>>();

  function shownPaths(): Array<string> {
    return [...deps.windows.keys()].flatMap((libraryId) => {
      const library = besideLibrary(libraryId);
      return library ? [library.paths.libraryRoot] : [];
    });
  }

  /** Keeps which Libraries have a window, so the next launch opens them again. */
  function remember(): void {
    try {
      const file = rememberedFile();
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ paths: shownPaths() }, null, 2));
    } catch (error) {
      deps.warn("[pond windows] remembering the open windows failed", error);
    }
  }

  function remembered(): Array<string> {
    try {
      return RememberedSchema.parse(
        JSON.parse(readFileSync(rememberedFile(), "utf8")),
      ).paths;
    } catch {
      return [];
    }
  }

  /** Brings forward the window that already shows the Library in this folder. */
  function bringForward(root: string): boolean {
    if (isSamePath(root, deps.shownRoot())) {
      deps.showFirstWindow();
      return true;
    }
    for (const [libraryId, window] of deps.windows) {
      const library = besideLibrary(libraryId);
      if (!library || window.isDestroyed()) continue;
      if (!isSamePath(library.paths.libraryRoot, root)) continue;
      present(window);
      return true;
    }
    return false;
  }

  /** Opens the Library in this folder beside the first window's, held and with its index open. */
  async function openBeside(
    root: string,
    take: boolean,
  ): Promise<{ libraryId: string } | { error: string }> {
    let libraryId: string;
    try {
      if (!existsSync(root)) {
        return { error: "This Library's folder is missing." };
      }
      if (await isLibraryBackup(root)) {
        return { error: "Use Restore Backup to open a copy of this snapshot." };
      }
      libraryId = readLibraryId(root) ?? readOrCreateLibraryId(root);
      await deps.download(root);
    } catch (error) {
      return { error: error instanceof Error ? error.message : UNOPENED };
    }
    try {
      const library = await openLibraryBeside(
        libraryPaths(deps.appData(), root, libraryId),
        { take },
      );
      return library ? { libraryId } : { error: IN_USE };
    } catch (error) {
      return { error: error instanceof Error ? error.message : UNOPENED };
    }
  }

  function scanOnce(libraryId: string): void {
    void inLibraryBeside(libraryId, deps.scan).catch((cause: unknown) => {
      /** Closing the window stops the scan on purpose. */
      if (besideLibrary(libraryId)) {
        deps.warn("[pond windows] scanning the Library failed", cause);
      }
    });
  }

  function recordOpened(root: string): void {
    try {
      recordRecentLibrary(join(deps.appData(), "recent-libraries.json"), root);
    } catch (error) {
      deps.warn("[pond windows] recording the recent Library failed", error);
    }
  }

  async function closeLibrary(libraryId: string): Promise<void> {
    deps.closePreviews(libraryId);
    try {
      /** What was asked of the Library before its window closed is written first. */
      if (besideLibrary(libraryId)) {
        await inLibraryBeside(libraryId, mutationsSettled);
      }
      await closeLibraryBeside(libraryId);
    } catch (error) {
      deps.warn("[pond windows] closing the Library failed", error);
    }
  }

  /** Resolves once the Library the window showed has closed here. */
  function windowClosed(libraryId: string): Promise<void> {
    /** Windows that close because the app quits come back at the next launch. */
    if (!deps.quitting()) remember();
    return closeLibrary(libraryId);
  }

  /**
   * Opens a Library in a window of its own, or brings forward the window that shows it.
   * With `take` off, a Library another copy of Pond has is left alone.
   */
  function open(
    path: string,
    { take = true }: { take?: boolean } = {},
  ): Promise<LibraryWindowResult> {
    const root = normalizeLibraryPath(path.trim());
    if (!root) {
      return Promise.resolve({ ok: false, error: "Pick a .pond library." });
    }
    /** Asked for twice before its window is up, a Library still gets one window. */
    const pending = opening.get(root);
    if (pending) return pending;
    const opened = openWindow(root, take).finally(() => opening.delete(root));
    opening.set(root, opened);
    return opened;
  }

  async function openWindow(
    root: string,
    take: boolean,
  ): Promise<LibraryWindowResult> {
    if (bringForward(root)) return { ok: true, path: root };
    const opened = await openBeside(root, take);
    if ("error" in opened) {
      /** The same Library reached the first window while this waited for it. */
      if (opened.error === IN_USE && bringForward(root)) {
        return { ok: true, path: root };
      }
      return { ok: false, error: opened.error };
    }
    try {
      await deps.openWindow(opened.libraryId, windowClosed);
    } catch (error) {
      await closeLibrary(opened.libraryId);
      return {
        ok: false,
        error: error instanceof Error ? error.message : UNOPENED,
      };
    }
    recordOpened(root);
    remember();
    scanOnce(opened.libraryId);
    return { ok: true, path: root };
  }

  /**
   * Shows another Library in a second window, in place of the one it shows. The first
   * window and its Library are left as they are. A Library that already has a window is
   * brought forward instead, and this window keeps its own.
   */
  async function switchWindow(
    senderId: number,
    path: string,
  ): Promise<LibraryWindowResult | { ok: false; reason: "cancelled" }> {
    const current = besideLibraryOfWindow(senderId);
    const window =
      current === undefined ? undefined : deps.windows.get(current);
    const shown = current === undefined ? undefined : besideLibrary(current);
    if (current === undefined || !window || !shown) {
      return { ok: false, error: "This window has no Library to switch from." };
    }
    const root = normalizeLibraryPath(path.trim());
    if (!root) return { ok: false, error: "Pick a .pond library." };
    if (isSamePath(root, shown.paths.libraryRoot)) {
      return { ok: true, path: root };
    }
    if (bringForward(root)) return { ok: false, reason: "cancelled" };
    const opened = await openBeside(root, true);
    if ("error" in opened) return { ok: false, error: opened.error };
    if (window.isDestroyed()) {
      await closeLibrary(opened.libraryId);
      return { ok: false, reason: "cancelled" };
    }
    showLibraryInWindow(senderId, opened.libraryId);
    deps.windows.delete(current);
    deps.windows.set(opened.libraryId, window);
    noteLibraryWindowFocused(senderId);
    recordOpened(root);
    remember();
    window.webContents.reload();
    scanOnce(opened.libraryId);
    await closeLibrary(current);
    return { ok: true, path: root };
  }

  /**
   * Opens again the windows that were open when Pond last quit. A Library whose folder is
   * gone, or that another copy of Pond has, is skipped and forgotten.
   */
  async function restore(): Promise<void> {
    for (const path of remembered()) {
      const result = await open(path, { take: false });
      if (!result.ok) {
        deps.warn("[pond windows] a remembered window was skipped", {
          path,
          error: result.error,
        });
      }
    }
    remember();
  }

  /** Closes the window of a Library whose folder is gone, since nothing in it can be read or saved. */
  function closeIfFolderGone(libraryId: string): boolean {
    const library = besideLibrary(libraryId);
    const window = deps.windows.get(libraryId);
    if (!library || !window || existsSync(library.paths.libraryRoot)) {
      return false;
    }
    if (!window.isDestroyed()) window.close();
    return true;
  }

  return { open, switchWindow, bringForward, restore, closeIfFolderGone };
}
