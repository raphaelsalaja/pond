/** Pure decisions for app start and shutdown, kept separate so they can be tested per platform. */

/** Windows and Linux have no wasOpenedAtLogin, so the login item passes this flag instead. */
export const LOGIN_LAUNCH_ARG = "--hidden";

/**
 * Whether Pond keeps running after its last window closes. macOS always does;
 * Windows only when the user asked to keep running in the tray, because the
 * default close would otherwise strand a hidden process.
 */
export function shouldStayResident(input: {
  platform: NodeJS.Platform;
  closeToTray: boolean;
  hasTray: boolean;
}): boolean {
  if (input.platform === "darwin") return true;
  if (input.platform === "win32") return input.closeToTray && input.hasTray;
  return input.hasTray;
}

/** Automatic keeps the macOS Dock icon only while a Pond window is open. */
export function shouldShowDock(input: {
  visibility: "automatic" | "always";
  openWindows: number;
}): boolean {
  return input.visibility === "always" || input.openWindows > 0;
}

/** A development Electron must not take over `pond://` from an installed Pond on Windows. */
export function protocolRegistration(input: {
  platform: NodeJS.Platform;
  hasInstanceLock: boolean;
  sandboxed: boolean;
  defaultApp: boolean;
}): "none" | "development" | "packaged" {
  if (input.sandboxed) return "none";
  if (input.platform === "win32") {
    if (!input.hasInstanceLock || input.defaultApp) return "none";
    return "packaged";
  }
  return input.defaultApp ? "development" : "packaged";
}

/**
 * A hidden Windows or Linux start with no notification-area icon would leave
 * nothing to click, so the window opens instead.
 */
export function resolveLaunchHidden(input: {
  platform: NodeJS.Platform;
  requested: boolean;
  trayEnabled: boolean;
}): boolean {
  if (input.platform === "darwin") return input.requested;
  return input.requested && input.trayEnabled;
}

/**
 * The MCP server speaks JSON-RPC on stdout, so nothing else may write there.
 * The log console transport prints to stdout and must be off from the first
 * log line, not only once the server starts.
 */
export function consoleLoggingEnabled(argv: ReadonlyArray<string>): boolean {
  return !argv.includes("--mcp");
}
