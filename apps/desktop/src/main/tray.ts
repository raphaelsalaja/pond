import { nativeTheme, Tray } from "electron";
import log from "electron-log/main.js";
import type { MenuActionId } from "../shared/constants";
import { pipelineSnapshot } from "./core/pipeline/reconciler";
import { closeTrayPanel, toggleTrayPanel } from "./core/tray-panel";
import { markStartup } from "./startup-timing";
import { createTrayController } from "./tray-controller";
import type { TraySurface } from "./tray-controller";
import { loadTrayIcon } from "./tray-icon";
import type { TrayDotSize } from "./tray-icon";
import { buildMenu } from "./tray-menu";
import { trayPanelEnabled } from "./tray-panel-control";
import { trayShowsDot } from "./tray-status";

export interface TrayOptions {
  onOpenLibrary: () => void | Promise<void>;
  onOpenSettings?: () => void | Promise<void>;
  onOpenDownloads?: () => void | Promise<void>;
  onMenuAction: (id: MenuActionId) => void | Promise<void>;
}

type TrayContents = Awaited<ReturnType<typeof buildMenu>>;

const controller = createTrayController<TrayOptions, TrayContents>({
  create: createTray,
  warn: (message, error) => log.warn(message, error),
  refreshDelayMs: 150,
  busyPollMs: 1000,
});

export function isTrayVisible(): boolean {
  return controller.isVisible();
}

export function setTrayVisible(visible: boolean): Promise<void> {
  return controller.setVisible(visible);
}

export function ensureTray(opts: TrayOptions): Promise<void> {
  return controller.show(opts);
}

export function queueTrayRefresh(): void {
  controller.queueRefresh();
}

function createTray(opts: TrayOptions): TraySurface<TrayContents> {
  let tray: Tray;
  try {
    tray = new Tray(loadTrayIcon());
  } catch (error) {
    log.error("[pond tray] failed to create tray", error);
    throw error;
  }
  tray.setToolTip("Pond");
  markStartup("tray-shown");
  log.info("[pond tray] created");
  /** Only the macOS template icon carries the running-Saves dot. */
  let dotSize: TrayDotSize | false = false;
  let contextMenu: TrayContents["menu"] | null = null;
  const panel = trayPanelEnabled(process.platform, process.env.POND_TRAY_PANEL);

  const onThemeUpdated = () => tray.setImage(loadTrayIcon(dotSize));
  /**
   * Windows and most Linux trays show the context menu on right-click, so a
   * plain click opens Pond. AppIndicator desktops may not emit `click`; the
   * menu's first item is the fallback there.
   */
  if (process.platform !== "darwin") {
    tray.on("click", () => void opts.onOpenLibrary());
    nativeTheme.on("updated", onThemeUpdated);
  } else if (panel) {
    tray.on("click", (_event, bounds) => {
      void toggleTrayPanel(bounds).catch((cause: unknown) =>
        log.warn("[pond tray] panel toggle failed", cause),
      );
    });
    tray.on("right-click", () => {
      if (contextMenu) tray.popUpContextMenu(contextMenu);
    });
  }

  return {
    build: () => buildMenu(opts, pipelineSnapshot().inflight),
    apply({ menu, tooltip, ingesting, inflight, dotSize: preferredDotSize }) {
      contextMenu = menu;
      /** A context menu attached on macOS owns the click, so the custom panel keeps it detached and pops it up only for right-click. */
      tray.setContextMenu(panel ? null : menu);
      tray.setToolTip(tooltip);
      const nextDotSize =
        process.platform === "darwin" && trayShowsDot({ inflight })
          ? preferredDotSize
          : false;
      if (nextDotSize !== dotSize) {
        dotSize = nextDotSize;
        tray.setImage(loadTrayIcon(dotSize));
      }
      return ingesting > 0 || inflight > 0;
    },
    destroy() {
      closeTrayPanel();
      nativeTheme.off("updated", onThemeUpdated);
      tray.destroy();
    },
  };
}
