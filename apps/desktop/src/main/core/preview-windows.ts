import { basename, dirname, extname } from "node:path";
import { saves } from "@pond/schema/db";
import type { SaveFile } from "@pond/schema/db";
import { eq } from "drizzle-orm";
import { BrowserWindow, dialog, Menu, shell } from "electron";
import type {
  BrowserWindowConstructorOptions,
  IpcMain,
  IpcMainInvokeEvent,
  MenuItemConstructorOptions,
} from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import { IPC } from "../../shared/constants";
import {
  PreviewFileActionSchema,
  PreviewNeighborRequestSchema,
  PreviewWindowConfigureSchema,
  PreviewWindowNavigateSchema,
  PreviewWindowOpenSchema,
  previewMediaProfile,
} from "../../shared/preview-window-contracts";
import type {
  PreviewFileAction,
  PreviewFileActionResult,
  PreviewNeighborRequest,
  PreviewWindowConfigure,
  PreviewWindowNavigate,
  PreviewWindowOpen,
  PreviewWindowState,
} from "../../shared/preview-window-contracts";
import { userError } from "../../shared/user-error";
import { getDb } from "../db";
import {
  inWindowLibrary,
  libraryHandle,
  resolveSaveFilePath,
  safeHandle,
} from "../ipc/helpers";
import { toWireSave } from "../ipc/wire";
import {
  detachedWindowChrome,
  detachedWindowTitle,
} from "../lib/detached-window-chrome";
import { followInterfaceZoom } from "../lib/follow-interface-zoom";
import { followTextSize } from "../lib/follow-text-size";
import { openSavedFile } from "../lib/open-saved-file";
import { pondMediaHost } from "../lib/pond-url";
import { resolveMainOut, resolvePreload } from "../lib/resolve-preload";
import {
  besideLibraryOfWindow,
  followWindowLibrary,
  forgetWindowLibrary,
} from "../lib/window-libraries";
import { mainWindowState } from "../window-state";
import { copyExportFile } from "./export-files";
import { getPrefs, setPrefs, subscribePrefs } from "./prefs";

/** The part of a Library window's page a preview needs to ask it for a neighbor. */
interface PreviewOpener {
  isDestroyed: () => boolean;
  send: (channel: string, request: PreviewNeighborRequest) => void;
}

interface PreviewEntry {
  window: BrowserWindow;
  state: PreviewWindowState;
  /** The page that opened the preview: it knows the list the Save sits in. */
  opener: PreviewOpener;
}

/**
 * The page a preview asks for the Save before or after its own: the one that opened it.
 * A preview of the first window's Library falls back to the first window, which may have
 * closed and come back as another page. One opened from a second window never does: the
 * first window shows another Library, and would answer with a Save of its own.
 */
export function previewNeighborAsks(input: {
  opener: PreviewOpener;
  first: PreviewOpener | null;
  fromSecondWindow: boolean;
}): PreviewOpener | null {
  if (!input.opener.isDestroyed()) return input.opener;
  if (input.fromSecondWindow) return null;
  return input.first && !input.first.isDestroyed() ? input.first : null;
}

function askForNeighbor(
  entry: PreviewEntry,
  request: PreviewNeighborRequest,
): void {
  previewNeighborAsks({
    opener: entry.opener,
    first: mainWindowState.current?.webContents ?? null,
    fromSecondWindow:
      besideLibraryOfWindow(entry.window.webContents.id) !== undefined,
  })?.send(IPC.previewNeighborRequest, request);
}

const entries = new Map<number, PreviewEntry>();
let libraryGeneration = 0;
const PreviewWindowIdSchema = z.number().int().positive();
const PREVIEW_ZOOM_RATIOS = [5, 10, 25, 50, 100, 200, 400, 800] as const;

export type PreviewContextMenuItem =
  | { type: "separator" }
  | {
      label: string;
      checked?: boolean;
      action:
        | { kind: "zoom"; zoom: number | null }
        | { kind: "configure"; patch: PreviewWindowConfigure }
        | { kind: "neighbor"; delta: -1 | 1 }
        | { kind: "close" };
    };

export function buildPreviewContextMenuItems(
  state: PreviewWindowState,
): Array<PreviewContextMenuItem> {
  const imageItems: Array<PreviewContextMenuItem> = [
    {
      label: "Fit",
      checked: state.zoom === null,
      action: { kind: "zoom", zoom: null },
    },
    ...PREVIEW_ZOOM_RATIOS.map((percent): PreviewContextMenuItem => ({
      label: `${percent}%`,
      checked: Math.round((state.zoom ?? 0) * 100) === percent,
      action: { kind: "zoom", zoom: percent / 100 },
    })),
    { type: "separator" },
    {
      label: "Mirror",
      checked: state.mirrored,
      action: {
        kind: "configure",
        patch: { windowId: state.windowId, mirrored: !state.mirrored },
      },
    },
    {
      label: "Grayscale",
      checked: state.grayscale,
      action: {
        kind: "configure",
        patch: { windowId: state.windowId, grayscale: !state.grayscale },
      },
    },
  ];
  const videoItems: Array<PreviewContextMenuItem> = [
    {
      label: "Fit",
      checked: state.size === "fit",
      action: {
        kind: "configure",
        patch: { windowId: state.windowId, size: "fit" },
      },
    },
    {
      label: "Fill",
      checked: state.size === "fill",
      action: {
        kind: "configure",
        patch: { windowId: state.windowId, size: "fill" },
      },
    },
  ];
  return [
    ...(state.mediaType === "image" ? imageItems : videoItems),
    {
      label: "Fullscreen",
      checked: state.fullscreen,
      action: {
        kind: "configure",
        patch: { windowId: state.windowId, fullscreen: !state.fullscreen },
      },
    },
    {
      label: "Keep on Top",
      checked: state.alwaysOnTop,
      action: {
        kind: "configure",
        patch: { windowId: state.windowId, alwaysOnTop: !state.alwaysOnTop },
      },
    },
    { type: "separator" },
    {
      label: "Previous",
      action: { kind: "neighbor", delta: -1 },
    },
    {
      label: "Next",
      action: { kind: "neighbor", delta: 1 },
    },
    { type: "separator" },
    { label: "Close", action: { kind: "close" } },
  ];
}

type PreviewTarget = Pick<
  PreviewWindowState,
  "title" | "url" | "originalPath" | "mediaType" | "source"
>;

export function previewTargetForFile(input: {
  saveId: string;
  title: string | null;
  file: Pick<SaveFile, "kind" | "path" | "mimeType">;
  kind: PreviewWindowOpen["kind"];
}): PreviewTarget | null {
  const profile = previewMediaProfile(input.file);
  if (
    !profile ||
    (input.kind === "presentation" && profile.mediaType !== "image")
  ) {
    return null;
  }
  return {
    title: input.title || input.file.path,
    url: `pond://${pondMediaHost(input.saveId)}/${encodeURIComponent(input.file.path).replaceAll(/%2F/gi, "/")}`,
    originalPath: input.file.path,
    ...profile,
  };
}

async function resolvePreviewTarget(
  saveId: string,
  fileIndex: number,
  kind: PreviewWindowOpen["kind"],
): Promise<PreviewTarget> {
  const db = await getDb();
  const row = db.select().from(saves).where(eq(saves.id, saveId)).get();
  if (!row) throw userError("The Save no longer exists.");
  const save = toWireSave(row);
  const file = save.files[fileIndex];
  if (!file) throw userError("The file no longer exists.");
  const previewTarget = previewTargetForFile({
    saveId,
    title: save.title,
    file,
    kind,
  });
  if (!previewTarget) {
    throw userError("This file cannot open in a preview window.");
  }
  const target = await resolveSaveFilePath(saveId, fileIndex);
  if (!target.ok) throw userError("The original file is unavailable.");
  return previewTarget;
}

function sendState(entry: PreviewEntry): void {
  if (!entry.window.isDestroyed()) {
    entry.window.webContents.send(IPC.previewState, entry.state);
  }
}

async function createPreviewWindow(
  event: { sender: PreviewOpener & { id: number } },
  input: PreviewWindowOpen,
): Promise<{ windowId: number }> {
  const generation = libraryGeneration;
  const target = await resolvePreviewTarget(
    input.saveId,
    input.fileIndex,
    input.kind,
  );
  const prefs = await getPrefs();
  /** A switch in the first window closes its previews. One opened from a second window stays with that window's Library. */
  const follows = besideLibraryOfWindow(event.sender.id) !== undefined;
  if (!follows && generation !== libraryGeneration) {
    throw userError("The Library changed.");
  }
  const presentation = input.kind === "presentation";
  const options: BrowserWindowConstructorOptions = {
    title: detachedWindowTitle(target.title),
    width: presentation ? 1280 : 720,
    height: presentation ? 800 : 560,
    minWidth: 320,
    minHeight: 240,
    show: false,
    frame: false,
    fullscreenable: true,
    alwaysOnTop: !presentation,
    backgroundColor: "#000000",
    autoHideMenuBar: true,
    webPreferences: {
      preload: resolvePreload("preview.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  };
  if (!presentation) Object.assign(options, detachedWindowChrome());
  const window = new BrowserWindow(options);
  const state: PreviewWindowState = {
    windowId: window.id,
    saveId: input.saveId,
    fileIndex: input.fileIndex,
    kind: input.kind,
    title: target.title,
    reduceMotion: prefs.preferences.reduceMotion,
    url: target.url,
    originalPath: target.originalPath,
    mediaType: target.mediaType,
    source: target.source,
    fullscreen: presentation,
    opacity: 1,
    alwaysOnTop: !presentation,
    rotation: 0,
    mirrored: false,
    grayscale: false,
    size: "fit",
    zoom: null,
    videoMuted: prefs.viewer.videoMuted,
  };
  const entry = { window, state, opener: event.sender };
  entries.set(window.id, entry);
  /** The preview's own calls read the Save, so they run in the Library its opener shows. */
  const pageId = window.webContents.id;
  followWindowLibrary(pageId, event.sender.id);
  window.on("closed", () => {
    entries.delete(window.id);
    forgetWindowLibrary(pageId);
  });
  const updateFullscreen = () => {
    entry.state = { ...entry.state, fullscreen: window.isFullScreen() };
    sendState(entry);
  };
  window.on("enter-full-screen", updateFullscreen);
  window.on("leave-full-screen", updateFullscreen);
  window.once("ready-to-show", () => {
    if (presentation) window.setFullScreen(true);
    window.show();
  });
  followInterfaceZoom(window.webContents, { getPrefs, subscribePrefs });
  followTextSize(window.webContents, { getPrefs, subscribePrefs });
  window.webContents.on("did-finish-load", () => sendState(entry));
  window.webContents.on("context-menu", (event) => {
    event.preventDefault();
    showPreviewContextMenu(entry);
  });

  try {
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (devUrl) {
      await window.loadURL(`${devUrl.replace(/\/$/, "")}/preview.html`);
    } else {
      await window.loadFile(resolveMainOut("../renderer/preview.html"));
    }
    return { windowId: window.id };
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    throw error;
  }
}

function configurePreviewWindow(input: PreviewWindowConfigure): void {
  const entry = entries.get(input.windowId);
  if (!entry || entry.window.isDestroyed()) {
    throw userError("The preview window closed.");
  }
  const { videoMuted, ...appearance } = input;
  const previousMuted = entry.state.videoMuted;
  entry.state = { ...entry.state, ...appearance };
  if (input.fullscreen !== undefined) {
    entry.window.setFullScreen(input.fullscreen);
  }
  if (input.opacity !== undefined) {
    entry.window.setOpacity(input.opacity);
  }
  if (input.alwaysOnTop !== undefined) {
    entry.window.setAlwaysOnTop(input.alwaysOnTop);
  }
  if (input.zoom !== undefined) {
    entry.state.size = input.zoom === null ? "fit" : "actual";
  }
  if (videoMuted !== undefined && videoMuted !== previousMuted) {
    entry.state = { ...entry.state, videoMuted };
    void setPrefs({ viewer: { videoMuted } }).catch(() => {
      log.warn("[pond preview] could not save mute");
    });
  }
  sendState(entry);
}

function showPreviewContextMenu(entry: PreviewEntry): void {
  const run = (
    item: Exclude<PreviewContextMenuItem, { type: "separator" }>,
  ) => {
    const action = item.action;
    if (action.kind === "zoom") {
      configurePreviewWindow({
        windowId: entry.state.windowId,
        zoom: action.zoom,
      });
      return;
    }
    if (action.kind === "configure") {
      configurePreviewWindow(action.patch);
      return;
    }
    if (action.kind === "neighbor") {
      askForNeighbor(entry, {
        windowId: entry.state.windowId,
        saveId: entry.state.saveId,
        delta: action.delta,
        kind: entry.state.kind,
      });
      return;
    }
    closePreviewWindow(entry.state.windowId);
  };
  const template = buildPreviewContextMenuItems(entry.state).map(
    (item): MenuItemConstructorOptions =>
      "type" in item
        ? { type: "separator" }
        : {
            label: item.label,
            type: item.checked === undefined ? "normal" : "checkbox",
            checked: item.checked,
            click: () => run(item),
          },
  );
  Menu.buildFromTemplate(template).popup({ window: entry.window });
}

async function navigatePreviewWindow(
  input: PreviewWindowNavigate,
): Promise<void> {
  const entry = entries.get(input.windowId);
  if (!entry || entry.window.isDestroyed()) {
    throw userError("The preview window closed.");
  }
  const target = await resolvePreviewTarget(
    input.saveId,
    input.fileIndex,
    entry.state.kind,
  );
  if (entries.get(input.windowId) !== entry || entry.window.isDestroyed()) {
    return;
  }
  entry.state = {
    ...entry.state,
    saveId: input.saveId,
    fileIndex: input.fileIndex,
    title: target.title,
    url: target.url,
    originalPath: target.originalPath,
    mediaType: target.mediaType,
    source: target.source,
    zoom: null,
    size: "fit",
    rotation: 0,
    mirrored: false,
    grayscale: false,
  };
  sendState(entry);
}

async function runPreviewFileAction(
  event: IpcMainInvokeEvent,
  input: PreviewFileAction,
): Promise<PreviewFileActionResult> {
  const entry = entries.get(input.windowId);
  if (
    !entry ||
    entry.window.isDestroyed() ||
    event.sender.id !== entry.window.webContents.id
  ) {
    throw userError("The preview window closed.");
  }
  const target = await resolveSaveFilePath(
    entry.state.saveId,
    entry.state.fileIndex,
  );
  if (!target.ok) {
    return {
      ok: false,
      error: "The original file is unavailable.",
    };
  }

  if (input.action === "open") {
    const error = await openSavedFile(target.path, shell);
    return error ? { ok: false, error } : { ok: true };
  }

  const extension = extname(target.path);
  const base = (
    entry.state.title || basename(entry.state.originalPath, extension)
  )
    .replaceAll(/[\\/:*?"<>|]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const picked = await dialog.showSaveDialog(entry.window, {
    defaultPath: `${base || "save"}${extension}`,
  });
  if (picked.canceled || !picked.filePath) {
    return { ok: false, reason: "cancelled" };
  }
  try {
    await copyExportFile(
      target.path,
      dirname(picked.filePath),
      basename(picked.filePath),
    );
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "Could not export this file.",
    };
  }
}

function requestPreviewNeighbor(
  event: IpcMainInvokeEvent,
  input: PreviewNeighborRequest,
): void {
  const entry = entries.get(input.windowId);
  if (
    !entry ||
    entry.window.isDestroyed() ||
    event.sender.id !== entry.window.webContents.id
  ) {
    throw userError("The preview window closed.");
  }
  askForNeighbor(entry, {
    ...input,
    saveId: entry.state.saveId,
    kind: entry.state.kind,
  });
}

function closePreviewWindow(windowId: PreviewWindowState["windowId"]): void {
  entries.get(windowId)?.window.close();
}

export function openPreviewWindowCount(): number {
  return entries.size;
}

export function closePreviewWindows(): void {
  libraryGeneration++;
  for (const [id, entry] of entries) {
    if (entry.window.isDestroyed()) {
      entries.delete(id);
      continue;
    }
    /** A preview opened from a second window shows that window's Library, which is still open. */
    if (besideLibraryOfWindow(entry.window.webContents.id) !== undefined) {
      continue;
    }
    entry.window.close();
    entries.delete(id);
  }
}

/** Closes the previews opened from a second window, whose Library closes with it. */
export function closePreviewWindowsOf(libraryId: string): void {
  for (const [id, entry] of entries) {
    if (entry.window.isDestroyed()) continue;
    if (besideLibraryOfWindow(entry.window.webContents.id) !== libraryId) {
      continue;
    }
    entry.window.close();
    entries.delete(id);
  }
}

/** Opens a preview window on a Save of the Library the calling window shows. */
export const openPreviewWindow = inWindowLibrary(createPreviewWindow);

export function registerPreviewWindowHandlers(bus: IpcMain): void {
  subscribePrefs((prefs) => {
    for (const entry of entries.values()) {
      if (entry.window.isDestroyed()) continue;
      entry.state = {
        ...entry.state,
        reduceMotion: prefs.preferences.reduceMotion,
        videoMuted: prefs.viewer.videoMuted,
      };
      sendState(entry);
    }
  });
  /** Opening, moving to another file and acting on the file each read the Save, so they run in the Library the window shows. */
  safeHandle(
    IPC.previewOpen,
    (event, raw) =>
      openPreviewWindow(event, PreviewWindowOpenSchema.parse(raw)),
    bus,
  );
  safeHandle(
    IPC.previewConfigure,
    (_event, raw) => {
      configurePreviewWindow(PreviewWindowConfigureSchema.parse(raw));
    },
    bus,
  );
  libraryHandle(
    IPC.previewNavigate,
    (_event, raw) =>
      navigatePreviewWindow(PreviewWindowNavigateSchema.parse(raw)),
    bus,
  );
  safeHandle(
    IPC.previewNeighborRequest,
    (event, raw) => {
      requestPreviewNeighbor(event, PreviewNeighborRequestSchema.parse(raw));
    },
    bus,
  );
  libraryHandle(
    IPC.previewFileAction,
    (event, raw) =>
      runPreviewFileAction(event, PreviewFileActionSchema.parse(raw)),
    bus,
  );
  safeHandle(
    IPC.previewClose,
    (_event, raw) => {
      closePreviewWindow(PreviewWindowIdSchema.parse(raw));
    },
    bus,
  );
}
