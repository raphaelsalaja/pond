import { randomUUID } from "node:crypto";
import type { Source } from "@pond/schema/db";
import type { ExtensionCookie } from "@pond/schema/session";
import { BrowserWindow, session } from "electron";
import type { Cookie, Session } from "electron";
import log from "electron-log/main.js";
import {
  isAuthCookieName,
  primaryDomainForSource,
  signInToSource,
} from "./refresh/harvest-window";
import { browserUserAgent } from "./refresh/harvest-window/constants";
import { homeUrlForSource } from "./refresh/sources";
import { importSessionCookies } from "./session-import";

export type SignInMode = "external" | "window";

/** Google refuses sign-in from embedded browsers, so YouTube keeps the browser and extension. */
const BROWSER_ONLY: ReadonlySet<Source> = new Set<Source>(["youtube"]);

/** Sites set several cookies around the auth one; wait for them to land before reading the jar. */
const SETTLE_MS = 1500;

const openWindows = new Map<Source, BrowserWindow>();

export function signsInInApp(source: Source): boolean {
  return (
    !BROWSER_ONLY.has(source) &&
    primaryDomainForSource(source) !== null &&
    homeUrlForSource(source) !== ""
  );
}

export function importableCookie(cookie: Cookie): ExtensionCookie {
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain ?? "",
    path: cookie.path ?? "/",
    secure: cookie.secure ?? false,
    httpOnly: cookie.httpOnly ?? false,
    sameSite: cookie.sameSite ?? "unspecified",
    expirationDate: cookie.expirationDate ?? null,
    hostOnly: cookie.hostOnly,
  };
}

function signInWebPreferences(ses: Session): Electron.WebPreferences {
  return {
    session: ses,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    plugins: false,
  };
}

/** Opens the source's sign-in page in a Pond window and connects the Account once the site sets its auth cookie. */
export async function signInToSourceInApp(
  source: Source,
): Promise<{ ok: boolean; mode: SignInMode }> {
  if (!signsInInApp(source)) return signInToSource(source);

  const existing = openWindows.get(source);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return { ok: true, mode: "window" };
  }

  /** No `persist:` prefix: the jar lives in memory, and only the cookies the import keeps reach disk. */
  const ses = session.fromPartition(`pond-sign-in-${randomUUID()}`);
  ses.setUserAgent(browserUserAgent());
  ses.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );

  const win = new BrowserWindow({
    width: 480,
    height: 720,
    minWidth: 360,
    minHeight: 480,
    autoHideMenuBar: true,
    webPreferences: signInWebPreferences(ses),
  });
  openWindows.set(source, win);

  /** "Continue with Google" and similar open a popup; it shares the jar so its cookies count. */
  win.webContents.setWindowOpenHandler(() => ({
    action: "allow",
    overrideBrowserWindowOptions: {
      width: 480,
      height: 720,
      autoHideMenuBar: true,
      webPreferences: signInWebPreferences(ses),
    },
  }));

  let settleTimer: NodeJS.Timeout | null = null;
  let importing = false;
  let connected = false;

  const tryImport = async (): Promise<void> => {
    if (importing || connected || win.isDestroyed()) return;
    importing = true;
    try {
      const cookies = (await ses.cookies.get({})).map(importableCookie);
      const result = await importSessionCookies(source, cookies);
      if (!result.ok) return;
      connected = true;
      log.info(`[pond sign-in] ${source}: connected from the Pond window`);
      if (!win.isDestroyed()) win.close();
    } catch (error) {
      log.warn(`[pond sign-in] ${source}: import failed`, error);
    } finally {
      importing = false;
    }
  };

  const onCookieChanged = (
    _event: Electron.Event,
    cookie: Cookie,
    _cause: string,
    removed: boolean,
  ): void => {
    if (removed || !isAuthCookieName(source, cookie.name, cookie.value)) {
      return;
    }
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => void tryImport(), SETTLE_MS);
  };
  ses.cookies.on("changed", onCookieChanged);

  win.on("closed", () => {
    if (settleTimer) clearTimeout(settleTimer);
    ses.cookies.removeListener("changed", onCookieChanged);
    openWindows.delete(source);
    void ses.clearStorageData().catch((cause: unknown) => {
      log.warn(
        `[pond sign-in] ${source}: clearing the window jar failed`,
        cause,
      );
    });
    if (!connected) log.info(`[pond sign-in] ${source}: window closed`);
  });

  const url = homeUrlForSource(source);
  void win.loadURL(url).catch((cause: unknown) => {
    log.warn(`[pond sign-in] ${source}: load failed`, url, cause);
  });
  log.info(`[pond sign-in] ${source}: opened Pond window`, url);
  return { ok: true, mode: "window" };
}
