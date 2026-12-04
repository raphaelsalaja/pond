/// <reference lib="dom" />

import type { MediaType } from "@pond/schema/db";
import { buildScrollListExpression } from "../lib/expression";
import type { inPageScrollCollect } from "../lib/scroll";
import type {
  ListEntry,
  ListHarvestArgs,
  ListHarvestResult,
} from "../list-types";
import { inPageTiktokNormalize } from "./normalize";

export function tiktokFavouritesUrl(handle: string): string {
  return `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
}

export interface TiktokListArgs extends ListHarvestArgs {
  /** Reads the collection page the window is on instead of the Favorites and Liked tabs. */
  collectionId?: string;
}

export function buildTiktokListExpression(args: TiktokListArgs): string {
  return buildScrollListExpression(
    inPageTiktokNormalize,
    inPageTiktokList,
    args,
  );
}

/** What `/api/collection/item_list/` answers. */
interface CollectionItemsReply {
  statusCode?: number;
  itemList?: Array<{
    id?: string;
    author?: { uniqueId?: string };
    /** Set on photo posts. */
    imagePost?: object;
  }>;
  hasMore?: boolean;
  cursor?: string | number;
}

async function inPageTiktokList(
  args: TiktokListArgs,
  scroll: ReturnType<typeof inPageScrollCollect>,
  norm: ReturnType<typeof inPageTiktokNormalize>,
): Promise<ListHarvestResult> {
  if (
    location.pathname.startsWith("/login") ||
    location.pathname.includes("/business")
  ) {
    return { ok: false, reason: "auth_required" };
  }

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
      tabs.find((el) => {
        const t = (el.textContent ?? "").trim().toLowerCase();
        return labels.includes(t);
      }) ?? null
    );
  };

  async function clickTab(
    selectors: string,
    labels: Array<string>,
  ): Promise<boolean> {
    const deadline = Date.now() + 8000;
    let tab: HTMLElement | null = null;
    while (Date.now() < deadline) {
      tab = findTab(selectors, labels);
      if (tab) {
        break;
      }
      await new Promise((r) => {
        setTimeout(r, 250);
      });
    }
    if (!tab) return false;
    tab.click();
    await new Promise((r) => {
      setTimeout(r, 1500);
    });
    return true;
  }

  /** The notifications panel links videos too, such as your reposts other people liked. */
  const NOTIFICATIONS = '[data-e2e^="inbox"]';

  const POST_LINK = 'a:is([href*="/video/"], [href*="/photo/"])';

  function collectFn(root: ParentNode = document) {
    const out: Array<{
      sourceId: string;
      url: string;
      title?: string;
      author?: string;
      mediaUrl?: string;
      mediaType?: MediaType;
      listKinds?: Array<"liked" | "saved">;
    }> = [];
    const seen = new Set<string>();
    const links = Array.from(
      root.querySelectorAll<HTMLAnchorElement>(POST_LINK),
    );
    for (const a of links) {
      if (a.closest(NOTIFICATIONS)) continue;
      const id = norm.extractPostId(a.href);
      if (!id || seen.has(id)) continue;
      seen.add(id);

      let pathname = "";
      try {
        pathname = new URL(a.href, location.origin).pathname;
      } catch {
        /** An unparseable href leaves the card without a handle. */
      }

      const card =
        a.closest(
          "[class*='DivItemContainer'], [class*='video-feed'], [data-e2e]",
        ) ?? a.parentElement;
      const img = (card ?? a).querySelector<HTMLImageElement>("img");
      const src = img?.src ?? img?.currentSrc ?? undefined;
      const mediaUrl = src && !src.startsWith("data:") ? src : undefined;
      const desc = card?.querySelector<HTMLElement>(
        "[data-e2e='video-desc'], [class*='video-meta-caption']",
      );
      const title = desc?.textContent?.trim() || undefined;
      const handleSegs = pathname.split("/").filter(Boolean);
      const author = handleSegs[0]?.startsWith("@") ? handleSegs[0] : undefined;

      out.push({
        sourceId: id,
        url: `https://www.tiktok.com${pathname}`,
        title,
        author,
        mediaUrl,
        mediaType: pathname.includes("/photo/") ? "image" : "video",
      });
    }
    return out;
  }

  const isItemsReply = (value: unknown): value is CollectionItemsReply =>
    Object(value) === value;

  /** Reads the collection by id from the endpoint its page uses; null when TikTok doesn't answer it. */
  async function readCollection(
    collectionId: string,
  ): Promise<ListHarvestResult | null> {
    const known = new Set(args.knownIds);
    const entries = new Map<string, ListEntry>();
    const done = (reachedEnd: boolean): ListHarvestResult => ({
      ok: true,
      entries: [...entries.values()],
      reachedEnd,
      seen: entries.size,
    });
    let cursor = "0";
    for (;;) {
      const params = new URLSearchParams({
        aid: "1988",
        app_name: "tiktok_web",
        device_platform: "web_pc",
        collectionId,
        count: "30",
        cursor,
        sourceType: "113",
      });
      let reply: unknown;
      try {
        const res = await fetch(`/api/collection/item_list/?${params}`, {
          credentials: "include",
        });
        if (res.status === 429) {
          return entries.size > 0
            ? done(false)
            : { ok: false, reason: "rate_limited" };
        }
        if (!res.ok) return null;
        reply = await res.json();
      } catch {
        return null;
      }
      if (!isItemsReply(reply) || reply.statusCode !== 0) return null;

      const items = reply.itemList ?? [];
      for (const { id, author, imagePost } of items) {
        if (!id || !author?.uniqueId) continue;
        const handle = `@${author.uniqueId}`;
        entries.set(id, {
          sourceId: id,
          url: `https://www.tiktok.com/${handle}/${imagePost ? "photo" : "video"}/${id}`,
          author: handle,
          mediaType: imagePost ? "image" : "video",
        });
      }
      const next = String(reply.cursor ?? "");
      if (!reply.hasMore || !next || next === cursor) return done(true);
      if (items.length > 0 && items.every(({ id }) => id && known.has(id))) {
        return done(true);
      }
      cursor = next;
    }
  }

  if (args.collectionId) {
    const read = await readCollection(args.collectionId);
    if (read) return read;
    const walked = await scroll({
      collectFn: () => {
        const main = document.querySelector("main");
        return main ? collectFn(main) : [];
      },
      knownIds: args.knownIds,
      hydrateSelector: `main ${POST_LINK}`,
    });
    if (!walked.ok) return walked;
    if (walked.entries.length === 0) return { ok: false, reason: "no_match" };
    return { ok: true, entries: walked.entries, reachedEnd: walked.reachedEnd };
  }

  type Kind = "liked" | "saved";
  type Entry = ReturnType<typeof collectFn>[number];

  function withListKind(entries: Array<Entry>, kind: Kind): Array<Entry> {
    return entries.map((e) => ({
      ...e,
      listKinds: Array.from(new Set([...(e.listKinds ?? []), kind])),
    }));
  }

  function unionList(primary: Array<Entry>, extra: Array<Entry>): Array<Entry> {
    const map = new Map<string, Entry>();
    for (const e of [...primary, ...extra]) {
      const prev = map.get(e.sourceId);
      if (!prev) {
        map.set(e.sourceId, e);
        continue;
      }
      map.set(e.sourceId, {
        ...prev,
        listKinds: Array.from(
          new Set([...(prev.listKinds ?? []), ...(e.listKinds ?? [])]),
        ),
      });
    }
    return Array.from(map.values());
  }

  const kinds = args.listKinds ?? ["saved", "liked"];
  let favoriteEntries: Array<Entry> = [];
  let favoritesEnd = true;
  if (kinds.includes("saved")) {
    await clickTab('[data-e2e="favorites-tab"], [data-e2e="favorite-tab"]', [
      "favorites",
      "favourites",
    ]);
    const favorites = await scroll({
      collectFn,
      knownIds: args.knownIds,
      hydrateSelector: POST_LINK,
    });
    if (!favorites.ok) return favorites;
    favoriteEntries = withListKind(favorites.entries, "saved");
    favoritesEnd = favorites.reachedEnd;
  }
  if (!kinds.includes("liked")) {
    return { ok: true, entries: favoriteEntries, reachedEnd: favoritesEnd };
  }

  const likedClicked = await clickTab(
    '[data-e2e="liked-tab"], [data-e2e="likes-tab"]',
    ["liked"],
  );
  if (!likedClicked) {
    return kinds.includes("saved")
      ? { ok: true, entries: favoriteEntries, reachedEnd: favoritesEnd }
      : { ok: false, reason: "no_match" };
  }

  const liked = await scroll({
    collectFn,
    knownIds: args.knownIds,
    hydrateSelector: POST_LINK,
  });
  if (!liked.ok) {
    return kinds.includes("saved")
      ? { ok: true, entries: favoriteEntries, reachedEnd: favoritesEnd }
      : liked;
  }

  const entries = unionList(
    favoriteEntries,
    withListKind(liked.entries, "liked"),
  );
  return {
    ok: true,
    entries,
    reachedEnd: favoritesEnd && liked.reachedEnd,
    seen: entries.length,
  };
}
