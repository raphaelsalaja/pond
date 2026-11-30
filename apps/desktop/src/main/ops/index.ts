import type { Source } from "@pond/schema/db";
import type { BrowserAgent, ExtensionCookie } from "@pond/schema/session";
import { enqueue, findSaveForUrl } from "../core/pipeline/enqueue";
import type { EnqueueOptions } from "../core/pipeline/enqueue";
import {
  importSessionCookies,
  refreshSessionCookies,
} from "../core/session-import";
import { getPendingSessionSource } from "../pending-session";
import { libraryInfo } from "./library";

export type { EnqueueOptions };
export { enqueue, findSaveForUrl, libraryInfo };

export function sessionPending(): { source: Source } | null {
  const source = getPendingSessionSource();
  return source ? { source } : null;
}

export function sessionImport(
  source: Source,
  cookies: Array<ExtensionCookie>,
  browser?: BrowserAgent,
) {
  return importSessionCookies(source, cookies, browser);
}

export function sessionRefresh(
  source: Source,
  cookies: Array<ExtensionCookie>,
  browser?: BrowserAgent,
) {
  return refreshSessionCookies(source, cookies, browser);
}
