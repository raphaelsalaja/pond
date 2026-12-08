import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { electronApi } from "./electron-api";

type AppPathName = "home" | "userData" | "logs";

export function sandboxAppPaths(sandbox: string) {
  const root = resolve(sandbox);
  return {
    userData: join(root, "app-data"),
    sessionData: join(root, "chromium"),
    logs: join(root, "logs"),
    home: join(root, "home"),
  } as const;
}

/** Electron's default locations for an app named Pond, for processes without Electron's `app`. */
export function defaultAppPath(
  name: AppPathName,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
): string {
  if (name === "home") return home;
  if (platform === "darwin") {
    return name === "userData"
      ? join(home, "Library", "Application Support", "Pond")
      : join(home, "Library", "Logs", "Pond");
  }
  const appData =
    platform === "win32"
      ? (env.APPDATA ?? join(home, "AppData", "Roaming"))
      : (env.XDG_CONFIG_HOME ?? join(home, ".config"));
  const userData = join(appData, "Pond");
  return name === "userData" ? userData : join(userData, "logs");
}

export function appPath(name: AppPathName): string {
  if (electronApi.app) return electronApi.app.getPath(name);
  const sandbox = process.env.POND_SANDBOX;
  if (sandbox) return sandboxAppPaths(sandbox)[name];
  return defaultAppPath(name, process.platform, process.env, homedir());
}

/** Set by the standalone MCP server, whose own executable is Pond's helper rather than Pond. */
export const APP_EXECUTABLE_ENV = "POND_APP_EXECUTABLE";

/** The executable that starts Pond's app, also from the plain Node MCP server. */
export function appExecutable(): string {
  return process.env[APP_EXECUTABLE_ENV] ?? process.execPath;
}

/** Only packaged builds ship the plain Node MCP server, so a process without Electron's `app` is packaged. */
export function appIsPackaged(): boolean {
  return electronApi.app?.isPackaged ?? true;
}
