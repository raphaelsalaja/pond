import { app, dialog } from "electron";
import {
  TRAY_PANEL_IPC,
  TrayPanelActionSchema,
  TrayPanelPresentSchema,
} from "../../shared/tray-panel-contracts";
import type {
  TrayPanelAction,
  TrayPanelSnapshot,
} from "../../shared/tray-panel-contracts";
import { importFiles } from "../core/import-files";
import { retryFailedSaves } from "../core/pipeline/enqueue-scheduling";
import { setReconcilerPaused } from "../core/pipeline/reconciler-client";
import {
  closeTrayPanel,
  isTrayPanelOpen,
  presentTrayPanel,
  setTrayPanelPicking,
  trayPanelArrow,
  trayPanelOwnsSender,
  trayPanelWindow,
} from "../core/tray-panel";

export { openTrayPanel } from "../core/tray-panel";
import { loadTrayPanelSnapshot } from "../core/tray-panel/status";
import { handleDeepLink } from "../deep-link";
import {
  getMainWindow,
  openLibraryWindow,
  resolveShellHint,
  runLibraryMenuAction,
} from "../window";
import { showFileRing } from "./file-ring-overlay";
import { safeHandle } from "./helpers";
import { showQuickCapture } from "./quick-capture-overlay";

async function snapshot(): Promise<TrayPanelSnapshot> {
  return loadTrayPanelSnapshot(await resolveShellHint());
}

function assertOwner(id: number): void {
  if (!trayPanelOwnsSender(id)) throw new Error("Not the Pond tray panel");
}

async function openSave(saveId: string): Promise<void> {
  closeTrayPanel();
  const link = `pond://item/${encodeURIComponent(saveId)}`;
  if (handleDeepLink(link, getMainWindow()) === "library") {
    await openLibraryWindow();
  }
}

async function openMenuAction(
  id: "library.search" | "nav.downloads" | "nav.sources" | "nav.settings",
): Promise<void> {
  closeTrayPanel();
  await runLibraryMenuAction(id);
}

async function addFiles(): Promise<TrayPanelSnapshot | null> {
  const win = trayPanelWindow();
  if (!win) return null;
  setTrayPanelPicking(true);
  try {
    const result = await dialog.showOpenDialog(win, {
      properties: ["openFile", "multiSelections"],
    });
    if (result.canceled || result.filePaths.length === 0)
      return await snapshot();
    const imported = await importFiles({ paths: result.filePaths });
    if (!imported.ok) throw new Error("Pond couldn't import those files.");
    return await snapshot();
  } finally {
    setTrayPanelPicking(false);
    if (!win.isDestroyed()) win.focus();
  }
}

async function runAction(
  action: TrayPanelAction,
): Promise<TrayPanelSnapshot | null> {
  switch (action.kind) {
    case "quick-capture":
      closeTrayPanel();
      await showQuickCapture();
      return null;
    case "file-ring":
      closeTrayPanel();
      await showFileRing();
      return null;
    case "add-files":
      return addFiles();
    case "search-library":
      await openMenuAction("library.search");
      return null;
    case "open-save":
      await openSave(action.saveId);
      return null;
    case "open-downloads":
      await openMenuAction("nav.downloads");
      return null;
    case "open-sources":
      await openMenuAction("nav.sources");
      return null;
    case "open-settings":
      await openMenuAction("nav.settings");
      return null;
    case "open-library":
      closeTrayPanel();
      await openLibraryWindow();
      return null;
    case "set-paused":
      await setReconcilerPaused(action.paused);
      return snapshot();
    case "retry-failed":
      await retryFailedSaves();
      return snapshot();
    case "quit":
      closeTrayPanel();
      app.quit();
      return null;
  }
}

export function registerTrayPanelIpc(): void {
  safeHandle(TRAY_PANEL_IPC.ready, async (event) => {
    assertOwner(event.sender.id);
    const arrow = trayPanelArrow();
    if (!arrow) return null;
    return { snapshot: await snapshot(), arrow };
  });
  safeHandle(TRAY_PANEL_IPC.present, (event, rawHeight) => {
    assertOwner(event.sender.id);
    presentTrayPanel(TrayPanelPresentSchema.parse(rawHeight));
  });
  safeHandle(TRAY_PANEL_IPC.refresh, (event) => {
    assertOwner(event.sender.id);
    if (!isTrayPanelOpen()) return null;
    return snapshot();
  });
  safeHandle(TRAY_PANEL_IPC.action, (event, raw) => {
    assertOwner(event.sender.id);
    return runAction(TrayPanelActionSchema.parse(raw));
  });
  safeHandle(TRAY_PANEL_IPC.dismiss, (event) => {
    assertOwner(event.sender.id);
    closeTrayPanel();
  });
}
