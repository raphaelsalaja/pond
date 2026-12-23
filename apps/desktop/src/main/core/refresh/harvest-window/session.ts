import { setTimeout as sleep } from "node:timers/promises";
import type { ConnectedAccount, Source } from "@pond/schema/db";
import { connectsByHandle } from "@pond/schema/sources";
import { session, shell } from "electron";
import type { Cookie, Session } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import { readMymindCredential } from "../../mymind/credentials";
import { extractorFor } from "../../pipeline/extractors";
import type { RequestPace } from "../../pipeline/request-pace";
import {
  listAccountsForSource,
  partitionForAccount,
} from "../../sync/accounts";
import { homeUrlForSource } from "../sources";
import { HARVEST_TIMEOUT_MS, NAV_TIMEOUT_MS, PARTITION } from "./constants";
import { looksLikeAuthWall, navigateWithTimeout } from "./navigation";
import { leaseProbeWindow } from "./pool";

type SignInMode = "external";

export async function signInToSource(
  source: Source,
): Promise<{ ok: boolean; mode: SignInMode }> {
  const url = homeUrlForSource(source);
  if (!url) return { ok: false, mode: "external" };
  try {
    await shell.openExternal(url);
    log.info("[pond refresh:signin] opened external browser for", source, url);
    return { ok: true, mode: "external" };
  } catch (error) {
    log.warn("[pond refresh:signin] openExternal failed", source, error);
    return { ok: false, mode: "external" };
  }
}

export async function isPartitionSignedIn(
  source: Source,
  partition: string,
): Promise<boolean> {
  const cookies = await listCookiesForSource(source, partition);
  return cookies.some((c) => isAuthCookie(source, c));
}

export async function readPartitionCookie(
  source: Source,
  partition: string,
  name: string,
): Promise<string | null> {
  const cookies = await listCookiesForSource(source, partition);
  return cookies.find((c) => c.name === name && c.value)?.value ?? null;
}

export async function isAccountConnected(
  account: ConnectedAccount,
): Promise<boolean> {
  if (account.source === "mymind") {
    return (await readMymindCredential(account.id)) !== null;
  }
  if (connectsByHandle(account.source)) {
    return account.identityKey !== null;
  }
  return isPartitionSignedIn(account.source, partitionForAccount(account.id));
}

export async function isSourceConnected(source: Source): Promise<boolean> {
  const accounts = await listAccountsForSource(source);
  for (const account of accounts) {
    if (await isAccountConnected(account)) return true;
  }
  return isPartitionSignedIn(source, PARTITION);
}

export interface ImportableCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "unspecified" | "no_restriction" | "lax" | "strict";
  expirationDate?: number | null;
  hostOnly?: boolean;
}

function cookieKey(c: {
  name: string;
  domain?: string;
  path?: string;
}): string {
  return [c.name, c.domain?.toLowerCase(), c.path ?? "/"].join("\0");
}

/**
 * Removes the cookies under `host` that the incoming session doesn't have. Runs before the write, because
 * Electron removes by name and URL, which can also match a fresh cookie of the same name.
 */
async function clearLeftoverCookies(
  persistent: Session,
  host: string,
  incoming: Array<ImportableCookie>,
): Promise<number> {
  const fresh = new Set(incoming.map(cookieKey));
  let cleared = 0;
  try {
    for (const held of await persistent.cookies.get({})) {
      const domain = (held.domain ?? "").replace(/^\./, "").toLowerCase();
      if (domain !== host && !domain.endsWith(`.${host}`)) continue;
      if (fresh.has(cookieKey(held))) continue;
      await persistent.cookies.remove(
        `https://${domain}${held.path ?? "/"}`,
        held.name,
      );
      cleared += 1;
    }
  } catch (error) {
    log.warn("[pond refresh:cookies] clearing leftovers failed", host, error);
  }
  return cleared;
}

export async function writePartitionCookies(args: {
  cookies: Array<ImportableCookie>;
  partition: string;
  /** Set when `cookies` is all the browser holds for this host, so anything else the partition kept is from an older session. */
  replaceHost?: string;
}): Promise<{ written: number; skipped: number; cleared: number }> {
  const persistent = session.fromPartition(args.partition);
  const cleared = args.replaceHost
    ? await clearLeftoverCookies(persistent, args.replaceHost, args.cookies)
    : 0;
  let written = 0;
  let skipped = 0;
  for (const c of args.cookies) {
    const hostForUrl = c.domain.replace(/^\./, "");
    const url = `${c.secure === false ? "http" : "https"}://${hostForUrl}${c.path ?? "/"}`;
    const details: Electron.CookiesSetDetails = {
      url,
      name: c.name,
      value: c.value,
      path: c.path ?? "/",
      secure: c.secure,
      httpOnly: c.httpOnly,
      sameSite: c.sameSite ?? "unspecified",
      expirationDate: c.expirationDate ?? undefined,
    };
    if (!c.hostOnly) details.domain = c.domain;
    try {
      await persistent.cookies.set(details);
      written += 1;
    } catch (error) {
      skipped += 1;
      log.warn(
        "[pond refresh:cookies] set failed",
        c.name,
        c.domain,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { written, skipped, cleared };
}

const ProbeHandleSchema = z.string().catch("");

export async function probeUserHandle(
  source: Source,
  partition: string,
  pace: RequestPace,
): Promise<string | null> {
  if (source === "reddit") {
    const { probeRedditHandle } = await import("../harvest/reddit/api");
    const viaApi = await probeRedditHandle(partition, pace);
    if (viaApi) return viaApi;
  }
  if (source === "cosmos") {
    const { probeCosmosHandle } = await import("../harvest/cosmos/api");
    return probeCosmosHandle(partition, pace);
  }
  if (source === "github") {
    const { probeGithubHandle } = await import("../harvest/github/account");
    const viaCookie = await probeGithubHandle(partition);
    if (viaCookie) return viaCookie;
  }
  if (source === "substack") {
    const { probeSubstackHandle } = await import("../harvest/substack/api");
    return probeSubstackHandle(partition, pace);
  }
  if (source === "tumblr") {
    const { probeTumblrHandle } = await import("../harvest/tumblr/api");
    return probeTumblrHandle(partition, pace);
  }
  if (source === "savee") {
    const { probeSaveeHandle } = await import("../harvest/savee/api");
    return probeSaveeHandle(partition, pace);
  }
  if (source === "behance") {
    const { probeBehanceHandle } = await import("../harvest/behance/api");
    return probeBehanceHandle(partition, pace);
  }
  if (source === "vimeo") {
    const { probeVimeoHandle } = await import("../harvest/vimeo/api");
    return probeVimeoHandle(partition, pace);
  }
  if (source === "tiktok") {
    const { probeTiktokHandle } = await import("../harvest/tiktok/api");
    const viaApi = await probeTiktokHandle(partition, pace);
    if (viaApi) return viaApi;
  }
  const lease = await leaseProbeWindow(source, partition, pace);
  try {
    const url = probeUrlForSource(source);
    const navOk = await navigateWithTimeout(lease.win, url, NAV_TIMEOUT_MS);
    if (!navOk) {
      log.warn("[pond refresh:probe] navigate failed", source, url);
      return null;
    }
    const current = lease.win.webContents.getURL();
    if (looksLikeAuthWall(current)) {
      log.info("[pond refresh:probe] auth wall hit", source, current);
      return null;
    }

    const expr = buildProbeExpression(source);
    const raw = ProbeHandleSchema.parse(
      await Promise.race([
        lease.win.webContents.executeJavaScript(expr, true),
        sleep(HARVEST_TIMEOUT_MS).then(() => "__pond_probe_timeout__"),
      ]),
    );
    if (!raw || raw === "__pond_probe_timeout__") {
      log.warn("[pond refresh:probe] no handle in DOM", source);
      return null;
    }
    const handle = raw.trim().replace(/^@/, "");
    return handle.length > 0 ? handle : null;
  } catch (error) {
    log.warn("[pond refresh:probe] unexpected error", source, error);
    return null;
  } finally {
    lease.release();
  }
}

function probeUrlForSource(source: Source): string {
  if (source === "tiktok") return "https://www.tiktok.com/";
  if (source === "arena") return "https://www.are.na/";
  if (source === "twitter") return "https://x.com/home";
  if (source === "instagram") return "https://www.instagram.com/";
  if (source === "pinterest") return "https://www.pinterest.com/me/";
  if (source === "youtube") return "https://www.youtube.com/account";
  if (source === "reddit") return "https://www.reddit.com/";
  if (source === "threads") return "https://www.threads.com/";
  if (source === "cosmos") return "https://www.cosmos.so/";
  if (source === "github") return "https://github.com/";
  if (source === "substack") return "https://substack.com/home";
  if (source === "tumblr") return "https://www.tumblr.com/";
  if (source === "savee") return "https://savee.com/you/";
  if (source === "behance") return "https://www.behance.net/";
  if (source === "vimeo") return "https://vimeo.com/";
  if (source === "dribbble") return "https://dribbble.com/";
  if (source === "unsplash") return "https://unsplash.com/";
  if (source === "marked") return "https://marked.dev/explore";
  /** The probe only calls Voyager, so it loads a static page rather than running the feed's tracking scripts on a session it just borrowed. */
  if (source === "linkedin") return "https://www.linkedin.com/robots.txt";
  if (source === "facebook") return "https://www.facebook.com/me";
  return homeUrlForSource(source);
}

function buildProbeExpression(source: Source): string {
  return extractorFor(source)?.probeExpression ?? "''";
}

function isAuthCookie(source: Source, cookie: Cookie): boolean {
  return isAuthCookieName(source, cookie.name, cookie.value);
}

export function isAuthCookieName(
  source: Source,
  name: string,
  value?: string,
): boolean {
  return extractorFor(source)?.authCookies(name, value) ?? false;
}

async function listCookiesForSource(
  source: Source,
  partition: string,
): Promise<Array<Cookie>> {
  const persistent = session.fromPartition(partition);
  const domain = primaryDomainForSource(source);
  if (!domain) return [];
  const host = domain.replace(/^\./, "").toLowerCase();
  try {
    /** `cookies.get({ domain })` does not return host-only subdomain cookies (cosmos auth lives on `www.cosmos.so`); fetch all and filter by host suffix. */
    const all = await persistent.cookies.get({});
    return all.filter((c) => {
      const ck = (c.domain ?? "").replace(/^\./, "").toLowerCase();
      return ck === host || ck.endsWith(`.${host}`);
    });
  } catch (error) {
    log.warn("[pond refresh:window] cookies.get failed", domain, error);
    return [];
  }
}

export function primaryDomainForSource(source: Source): string | null {
  return extractorFor(source)?.cookieDomain ?? null;
}
