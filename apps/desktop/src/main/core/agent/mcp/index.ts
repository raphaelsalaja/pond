import {
  serveStdio,
  StdioServerTransport,
} from "@modelcontextprotocol/server/stdio";
import log from "electron-log/main.js";
import { openMcpStdin, watchMcpHost } from "../mcp-host";
import { createPondServer, loadPondSkills } from "./server";

export async function startPondMcp(
  version: string,
  quit: () => void,
): Promise<void> {
  log.transports.console.level = false;
  const skills = await loadPondSkills().catch((cause: unknown) => {
    log.error("[pond mcp] skill catalog failed; serving without it", cause);
    return undefined;
  });
  let quitting = false;
  const quitOnce = (reason: string) => {
    if (quitting) return;
    quitting = true;
    stopWatching();
    log.info("[pond mcp] host disconnected; quitting", reason);
    void handle.close().finally(quit);
  };
  const stdin = openMcpStdin(process.platform);
  const handle = serveStdio(() => createPondServer(version, skills), {
    legacy: "serve",
    transport: new StdioServerTransport(stdin),
    onerror: (error) => log.warn("[pond mcp] transport error", error),
  });
  const stopWatching = watchMcpHost({
    stdin,
    parentPid: () => process.ppid,
    onLost: quitOnce,
    every: (run, ms) => {
      const timer = setInterval(run, ms);
      timer.unref();
      return () => clearInterval(timer);
    },
  });
}
