import { sourceIdFromUrl } from "@pond/schema/sources";
import log from "electron-log/main.js";

const RESOLVE_TIMEOUT_MS = 5000;
const PINTEREST_SHORT_LINK = /^https?:\/\/pin\.it\/[A-Za-z0-9]+/i;

/** Follows a short link and answers with the address it lands on. */
export type FollowShortLink = (url: string) => Promise<string>;

async function followRedirects(url: string): Promise<string> {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
  });
  await response.body?.cancel();
  return response.url;
}

export function isShortLink(url: string): boolean {
  return PINTEREST_SHORT_LINK.test(url);
}

/** The pin a `pin.it` link opens, or the link itself when Pinterest can't say. */
export async function resolveShortLink(
  url: string,
  follow: FollowShortLink = followRedirects,
): Promise<string> {
  try {
    const target = await follow(url);
    const pinId = sourceIdFromUrl("pinterest", target);
    return pinId && /^\d+$/.test(pinId) && !isShortLink(target)
      ? `https://www.pinterest.com/pin/${pinId}/`
      : url;
  } catch (error) {
    log.warn("[pond pipeline:enqueue] could not resolve short link", error);
    return url;
  }
}
