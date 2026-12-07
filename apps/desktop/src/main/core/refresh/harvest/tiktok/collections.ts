/// <reference lib="dom" />

import type { ImportCollection } from "@pond/schema/db";
import type { CollectionsReply } from "../lib/collections-reply";

/** TikTok routes collections as `/@:uniqueId/collection/:title(.+)-:id`; the title is display-only. */
export function tiktokCollectionUrl(
  handle: string,
  collection: ImportCollection,
): string {
  const title = collection.name.trim() || "collection";
  return `https://www.tiktok.com/@${encodeURIComponent(handle)}/collection/${encodeURIComponent(title)}-${encodeURIComponent(collection.id)}`;
}

export function buildTiktokCollectionsExpression(): string {
  return `(async () => {
    try { return await (${inPageTiktokCollections.toString()})(); }
    catch (e) {
      return { ok: false, reason: 'unknown', detail: 'threw ' + String(e && e.message || e).slice(0, 200) };
    }
  })()`;
}

interface HydrationUser {
  user?: { secUid?: string };
  userInfo?: { user?: { secUid?: string } };
}

/** The part of `__UNIVERSAL_DATA_FOR_REHYDRATION__` that names the profile. */
interface TiktokHydrationBlob {
  __DEFAULT_SCOPE__?: {
    "webapp.user-detail"?: HydrationUser;
    "webapp.app-context"?: HydrationUser;
  };
}

/** What `/api/user/collection_list/` answers. */
interface CollectionListReply {
  statusCode?: number;
  status_code?: number;
  collectionList?: Array<{
    collectionId?: string | number;
    name?: string;
    total?: number;
  }>;
  hasMore?: boolean;
  cursor?: string | number;
}

/**
 * Lists your collections on your own profile. It asks the web app's
 * collection list endpoint first, which the page signs for us, and falls
 * back to reading the cards under Favorites › Collections.
 */
async function inPageTiktokCollections(): Promise<CollectionsReply> {
  if (location.pathname.startsWith("/login")) {
    return { ok: false, reason: "auth_required" };
  }
  type Collection = { id: string; name: string; count: number | null };
  const wait = (ms: number) =>
    new Promise((r) => {
      setTimeout(r, ms);
    });

  const looksLikeChallenge = (): boolean =>
    Boolean(
      document.querySelector(
        '#captcha-container, #captcha_container, .captcha_verify_container, [class*="captcha-verify"], [id*="verify-bar"]',
      ),
    );

  const isHydration = (value: unknown): value is TiktokHydrationBlob =>
    Object(value) === value;
  const isListReply = (value: unknown): value is CollectionListReply =>
    Object(value) === value;

  /** Reads the hydration blob TikTok renders into every profile page. */
  const readSecUid = (): string | null => {
    const script = document.querySelector(
      "#__UNIVERSAL_DATA_FOR_REHYDRATION__",
    );
    if (!script?.textContent) return null;
    try {
      const parsed: unknown = JSON.parse(script.textContent);
      const scope = isHydration(parsed) ? parsed.__DEFAULT_SCOPE__ : undefined;
      const secUid =
        scope?.["webapp.user-detail"]?.userInfo?.user?.secUid ??
        scope?.["webapp.app-context"]?.user?.secUid ??
        scope?.["webapp.app-context"]?.userInfo?.user?.secUid;
      return secUid && /^[\w-]{8,}$/.test(secUid) ? secUid : null;
    } catch {
      return null;
    }
  };

  const readFromApi = async (): Promise<
    | { ok: true; collections: Array<Collection> }
    | { ok: false; detail: string; rateLimited?: boolean }
  > => {
    const secUid = readSecUid();
    if (!secUid) return { ok: false, detail: "api no secUid" };
    const collections: Array<Collection> = [];
    const seen = new Set<string>();
    let cursor = "0";
    for (let page = 0; page < 50; page++) {
      const params = new URLSearchParams({
        aid: "1988",
        app_name: "tiktok_web",
        device_platform: "web_pc",
        count: "30",
        cursor,
        secUid,
      });
      let body: CollectionListReply;
      try {
        const res = await fetch(`/api/user/collection_list/?${params}`, {
          credentials: "include",
        });
        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            detail: `api ${res.status}`,
            rateLimited: res.status === 429,
          };
        }
        if (!text.trim()) return { ok: false, detail: "api empty body" };
        const parsed: unknown = JSON.parse(text);
        if (!isListReply(parsed)) return { ok: false, detail: "api not json" };
        body = parsed;
      } catch (error) {
        return {
          ok: false,
          detail: `api threw ${String(error).slice(0, 120)}`,
        };
      }
      const status = body.statusCode ?? body.status_code ?? 0;
      if (status !== 0) return { ok: false, detail: `api status ${status}` };
      for (const item of body.collectionList ?? []) {
        const id = String(item.collectionId ?? "");
        if (!/^\d+$/.test(id) || seen.has(id)) continue;
        seen.add(id);
        collections.push({
          id,
          name: String(item.name ?? "").trim(),
          /** The reply check drops a count that isn't a number. */
          count: item.total ?? null,
        });
      }
      const next = String(body.cursor ?? "");
      if (!body.hasMore || !next || next === cursor) break;
      cursor = next;
    }
    return { ok: true, collections };
  };

  /** Mirrors the list scraper: TikTok serves both tab names, and the text is the last resort. */
  const findTab = (
    selectors: string,
    labels: Array<string>,
  ): HTMLElement | null => {
    const direct = document.querySelector<HTMLElement>(selectors);
    if (direct) return direct;
    const tabs = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button[role="tab"], a[role="tab"], [role="tab"]',
      ),
    );
    return (
      tabs.find((el) =>
        labels.includes((el.textContent ?? "").trim().toLowerCase()),
      ) ?? null
    );
  };
  const waitForTab = async (
    selectors: string,
    labels: Array<string>,
    timeoutMs: number,
  ): Promise<HTMLElement | null> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const tab = findTab(selectors, labels);
      if (tab || Date.now() >= deadline) return tab;
      await wait(250);
    }
  };

  const api = await readFromApi();
  if (api.ok) return { ok: true, collections: api.collections };
  if (api.rateLimited) {
    return { ok: false, reason: "rate_limited", detail: api.detail };
  }
  if (looksLikeChallenge()) {
    return { ok: false, reason: "checkpoint", detail: api.detail };
  }

  const favorites = await waitForTab(
    '[data-e2e="favorites-tab"], [data-e2e="favorite-tab"]',
    ["favorites", "favourites"],
    15_000,
  );
  if (!favorites) {
    if (looksLikeChallenge()) {
      return { ok: false, reason: "checkpoint", detail: api.detail };
    }
    return {
      ok: false,
      reason: "unknown",
      detail: `${api.detail}; no favorites tab on ${location.pathname}`,
    };
  }
  favorites.click();
  const section = await waitForTab(
    '[data-e2e="sub-tab-collections"], [data-e2e="collections-tab"]',
    ["collections"],
    8000,
  );
  if (!section) {
    /** Accounts without collections get no Collections switcher at all. */
    return { ok: true, collections: [] };
  }
  /** The section switcher changes tab on focus, not click. */
  section.focus();
  section.click();

  const CARD = '[data-e2e="collection-list-item"]';
  const LINK = 'a[href*="/collection/"]';
  const cards = (): Array<Element> => {
    const found = Array.from(document.querySelectorAll(CARD));
    return found.length > 0
      ? found
      : Array.from(document.querySelectorAll(LINK));
  };
  const firstCardBy = Date.now() + 6000;
  while (cards().length === 0 && Date.now() < firstCardBy) await wait(250);
  let last = -1;
  let stable = 0;
  for (let round = 0; round < 40 && stable < 3; round++) {
    const count = cards().length;
    if (count === last) {
      stable += 1;
    } else {
      stable = 0;
      last = count;
    }
    window.scrollTo(0, document.body.scrollHeight);
    await wait(700);
  }

  const collections: Array<Collection> = [];
  const seen = new Set<string>();
  for (const card of cards()) {
    const href = (
      card.matches(LINK) ? card : card.querySelector(LINK)
    )?.getAttribute("href");
    if (!href) continue;
    let path: string;
    try {
      path = decodeURIComponent(new URL(href, location.origin).pathname);
    } catch {
      continue;
    }
    const match = /\/collection\/(.+)-(\d+)\/?$/.exec(path);
    const title = match?.[1];
    const id = match?.[2];
    if (!title || !id || seen.has(id)) continue;
    seen.add(id);
    const labels = card.querySelectorAll(
      '[data-e2e="collection-card-footer"] span',
    );
    const digits = (labels[1]?.textContent ?? "").replaceAll(/\D/g, "");
    collections.push({
      id,
      name: labels[0]?.textContent?.trim() || title,
      count: digits ? Number(digits) : null,
    });
  }
  return { ok: true, collections };
}
