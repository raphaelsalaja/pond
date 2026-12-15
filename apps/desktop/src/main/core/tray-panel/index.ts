import { BrowserWindow, screen } from "electron";
import type { BrowserWindowConstructorOptions, Rectangle } from "electron";
import type { TrayPanelArrow } from "../../../shared/tray-panel-contracts";
import { lockRendererZoom } from "../../lib/lock-renderer-zoom";
import { resolveMainOut, resolvePreload } from "../../lib/resolve-preload";
import { overlayBehavior } from "../file-ring-overlay/placement";
import {
  suppressesTrayReopen,
  trayPanelArrowPosition,
  trayPanelBounds,
  trayPanelResizeY,
} from "./placement";

let panel: BrowserWindow | null = null;
let currentArrow: TrayPanelArrow | null = null;
let picking = false;
let closedAt = 0;

export function trayPanelOwnsSender(id: number): boolean {
  return Boolean(panel && !panel.isDestroyed() && panel.webContents.id === id);
}

export function trayPanelWindow(): BrowserWindow | null {
  return panel && !panel.isDestroyed() ? panel : null;
}

export function isTrayPanelOpen(): boolean {
  return panel !== null;
}

export function trayPanelArrow(): TrayPanelArrow | null {
  return currentArrow;
}

export function setTrayPanelPicking(next: boolean): void {
  picking = next;
}

export function closeTrayPanel(): void {
  const win = panel;
  panel = null;
  currentArrow = null;
  picking = false;
  if (win && !win.isDestroyed()) win.close();
}

/** A fresh window per open, because a hidden one would keep Pond running after its last real window closes. */
export async function openTrayPanel(anchor: Rectangle): Promise<void> {
  closeTrayPanel();
  const behavior = overlayBehavior(
    process.platform,
    process.env.XDG_SESSION_TYPE,
  );
  const bounds = trayPanelBounds(
    anchor,
    screen.getAllDisplays().map((display) => display.workArea),
  );
  if (!bounds) return;
  currentArrow = trayPanelArrowPosition(anchor, bounds);
  const options: BrowserWindowConstructorOptions = {
    ...bounds,
    title: "Pond",
    show: false,
    frame: false,
    transparent: true,
    vibrancy: process.platform === "darwin" ? "popover" : undefined,
    visualEffectState:
      process.platform === "darwin" ? "followWindow" : undefined,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: resolvePreload("tray-panel.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  };
  if (behavior.panel) options.type = "panel";
  const win = new BrowserWindow(options);
  panel = win;
  lockRendererZoom(win.webContents);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.setAlwaysOnTop(true, "pop-up-menu");
  if (behavior.allWorkspaces) {
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }
  win.on("blur", () => {
    if (panel === win && !picking) closeTrayPanel();
  });
  win.once("closed", () => {
    closedAt = Date.now();
    if (panel !== win) return;
    panel = null;
    currentArrow = null;
    picking = false;
  });
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  try {
    if (devUrl) {
      await win.loadURL(new URL("tray-panel.html", `${devUrl}/`).toString());
    } else {
      await win.loadFile(resolveMainOut("../renderer/tray-panel.html"));
    }
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
}

export async function toggleTrayPanel(anchor: Rectangle): Promise<void> {
  if (isTrayPanelOpen()) {
    closeTrayPanel();
    return;
  }
  if (suppressesTrayReopen(closedAt, Date.now())) return;
  await openTrayPanel(anchor);
}

/** Shown only after the renderer paints, so the panel never flashes empty. */
export function presentTrayPanel(height?: number): void {
  const win = panel;
  if (!win || win.isDestroyed() || win.isVisible()) return;
  if (height !== undefined) {
    const content = win.getContentBounds();
    const nextHeight = Math.round(
      Math.max(320, Math.min(height, content.height)),
    );
    if (Math.abs(nextHeight - content.height) > 1) {
      win.setContentSize(content.width, nextHeight);
      if (currentArrow?.edge === "bottom") {
        win.setPosition(
          content.x,
          trayPanelResizeY(content, nextHeight, currentArrow.edge),
        );
      }
    }
  }
  win.showInactive();
  win.focus();
}
