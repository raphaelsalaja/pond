import { contextBridge, ipcRenderer } from "electron";
import type {
  TrayPanelAction,
  TrayPanelReady,
  TrayPanelSnapshot,
} from "../shared/tray-panel-contracts";

/** Sandboxed preloads can't require sibling chunks, so channels are inlined instead of imported from the shared contract. */
const TRAY_PANEL_IPC = {
  ready: "pond:tray-panel-ready",
  present: "pond:tray-panel-present",
  refresh: "pond:tray-panel-refresh",
  action: "pond:tray-panel-action",
  dismiss: "pond:tray-panel-dismiss",
} as const;

const trayPanelApi = {
  ready(): Promise<TrayPanelReady | null> {
    return ipcRenderer.invoke(TRAY_PANEL_IPC.ready);
  },
  present(height?: number): Promise<void> {
    return ipcRenderer.invoke(TRAY_PANEL_IPC.present, height);
  },
  refresh(): Promise<TrayPanelSnapshot | null> {
    return ipcRenderer.invoke(TRAY_PANEL_IPC.refresh);
  },
  action(action: TrayPanelAction): Promise<TrayPanelSnapshot | null> {
    return ipcRenderer.invoke(TRAY_PANEL_IPC.action, action);
  },
  dismiss(): Promise<void> {
    return ipcRenderer.invoke(TRAY_PANEL_IPC.dismiss);
  },
};

contextBridge.exposeInMainWorld("pondTrayPanel", trayPanelApi);
export type PondTrayPanelApi = typeof trayPanelApi;
