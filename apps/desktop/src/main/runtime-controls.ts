import type { Prefs } from "@pond/schema/db";
import { z } from "zod";
import { DEFAULT_INGEST_PORT } from "../shared/constants";
import { outsideLibrary } from "./database/guest";

interface RuntimeServer {
  port: number;
  host: string;
  close(): Promise<void>;
}

interface RuntimeDependencies {
  getPrefs(): Promise<Prefs>;
  invalidatePrefs(): void;
  startHttpServer(
    port: number,
    bind: Prefs["api"]["bindAddress"],
  ): Promise<RuntimeServer>;
  setTrayVisible(visible: boolean): Promise<void>;
  refreshTray(): void;
  isPackaged: boolean;
  setLoginItemSettings(settings: { openAtLogin: boolean }): Promise<void>;
  setCloseToTray(enabled: boolean): void;
  applyAppIcon(windowPrefs: Prefs["window"]): Promise<void>;
  warn(message: string, error: Error): void;
}

const ListenErrorSchema = z.object({ code: z.string() });

/** Says why the port refused, in words Settings can show. */
function listenFailure(code: string | undefined, port: number): string {
  if (code === "EADDRINUSE") return `Another app is using port ${port}.`;
  if (code === "EACCES") return `Pond isn't allowed to use port ${port}.`;
  return "Pond couldn't start the Local API.";
}

/** Whether the Local API is listening, or why the last start failed. */
export type HttpServerStatus =
  | { running: true; port: number; host: string }
  | { running: false; error: string | null };

export function createRuntimeControls(deps: RuntimeDependencies) {
  let httpServer: RuntimeServer | null = null;
  let httpError: string | null = null;

  async function listen(prefs: Prefs) {
    const port = prefs.api.port || DEFAULT_INGEST_PORT;
    try {
      /** The server outlives the Library whose window restarts it. */
      httpServer = await outsideLibrary(() =>
        deps.startHttpServer(port, prefs.api.bindAddress),
      );
    } catch (error) {
      httpError = listenFailure(
        ListenErrorSchema.safeParse(error).data?.code,
        port,
      );
      throw error;
    }
    httpError = null;
    return { port: httpServer.port, host: httpServer.host };
  }

  async function startHttpServer() {
    return listen(await deps.getPrefs());
  }

  async function replaceHttpServer(prefs: Prefs) {
    if (httpServer) {
      try {
        await httpServer.close();
      } catch (error) {
        deps.warn(
          "[pond] http close failed",
          error instanceof Error ? error : new Error(String(error)),
        );
      }
      httpServer = null;
    }
    return listen(prefs);
  }

  return {
    startHttpServer,
    async closeHttpServer() {
      await httpServer?.close();
      httpServer = null;
    },
    httpServerStatus(): HttpServerStatus {
      return httpServer
        ? { running: true, port: httpServer.port, host: httpServer.host }
        : { running: false, error: httpError };
    },
    async restartHttpServer() {
      deps.invalidatePrefs();
      const prefs = await deps.getPrefs();
      return replaceHttpServer(prefs);
    },
    async applyPrefsAtRuntime() {
      deps.invalidatePrefs();
      const prefs = await deps.getPrefs();
      await deps.setTrayVisible(prefs.quickCapture.menuBarIcon);
      deps.refreshTray();
      if (deps.isPackaged) {
        await deps.setLoginItemSettings({
          openAtLogin: prefs.quickCapture.launchAtLogin,
        });
      }
      deps.setCloseToTray(prefs.window.closeToTray === true);
      await deps.applyAppIcon(prefs.window);
    },
    async applyWindowPrefsAtRuntime() {
      deps.invalidatePrefs();
      const prefs = await deps.getPrefs();
      deps.setCloseToTray(prefs.window.closeToTray === true);
    },
  };
}
