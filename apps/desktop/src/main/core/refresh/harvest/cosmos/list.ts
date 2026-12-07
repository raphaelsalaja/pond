import type { BrowserValidators } from "../lib/browser-validation";
import { browserValidationSource } from "../lib/browser-validation-source";
/// <reference lib="dom" />

import type { MediaType } from "@pond/schema/db";
import type { ListHarvestArgs, ListHarvestResult } from "../list-types";
import { inPageCosmosNormalize } from "./normalize";

interface JsonRecord {
  [key: string]: JsonValue;
}

type JsonValue =
  | string
  | number
  | boolean
  | null
  | Array<JsonValue>
  | JsonRecord;

export const COSMOS_LIST_URL = "https://www.cosmos.so/library";

const SCROLL_DEADLINE_MS = 60_000;

export function buildCosmosListExpression(args: ListHarvestArgs): string {
  const normSrc = `(${inPageCosmosNormalize.toString()})(validators)`;
  const fnSrc = `(${inPageCosmosList.toString()})`;
  const enriched = { ...args, scrollDeadlineMs: SCROLL_DEADLINE_MS };
  return `(async () => {
    ${browserValidationSource}
    const validators = PondHarvestValidation.browserValidators;
    const args = ${JSON.stringify(enriched)};
    const norm = ${normSrc};
    try { return await ${fnSrc}(args, validators, norm); }
    catch (e) { return { ok: false, reason: 'timeout', error: String(e) }; }
  })()`;
}

async function inPageCosmosList(
  args: ListHarvestArgs & { scrollDeadlineMs: number },
  validators: BrowserValidators,
  norm: ReturnType<typeof inPageCosmosNormalize>,
): Promise<ListHarvestResult> {
  if (
    location.pathname.startsWith("/login") ||
    location.pathname.startsWith("/sign-in") ||
    location.pathname.startsWith("/auth")
  ) {
    return { ok: false, reason: "auth_required" };
  }

  interface CosmosEntryMedia {
    url: string;
    type?: MediaType;
    poster?: string;
  }

  interface CosmosEntry {
    sourceId: string;
    url: string;
    title?: string;
    description?: string;
    author?: string;
    mediaUrl?: string;
    mediaUrls?: Array<CosmosEntryMedia>;
    mediaType?: MediaType;
    savedAt?: string;
  }

  const isRecord = (value: unknown): value is JsonRecord =>
    validators.object.safeParse(value).success;
  const isWalkable = (value: unknown): value is JsonValue =>
    Array.isArray(value) || isRecord(value);

  const known = new Set(args.knownIds.map(String));
  const collected = new Map<string, CosmosEntry>();
  const { upgradeCosmosImage } = norm;

  const entryFromTile = (tile: JsonRecord): CosmosEntry | null => {
    const element = norm.elementFromTile(tile);
    if (!element) return null;
    const entry: CosmosEntry = {
      sourceId: element.sourceId,
      url: element.url,
    };
    if (element.title) entry.title = element.title;
    if (element.description) entry.description = element.description;
    if (element.author) entry.author = element.author;
    if (element.mediaUrl) entry.mediaUrl = element.mediaUrl;
    if (element.mediaUrls) entry.mediaUrls = element.mediaUrls;
    entry.mediaType = element.mediaType;
    if (element.createdAt !== undefined) entry.savedAt = element.createdAt;
    return entry;
  };

  interface IngestResult {
    added: number;
  }

  const walk = (root: JsonValue): IngestResult => {
    let added = 0;
    const stack: Array<JsonValue> = [root];
    let safety = 250_000;
    while (stack.length > 0 && safety > 0) {
      safety -= 1;
      const node = stack.pop();
      if (node === null || node === undefined) {
        continue;
      }
      if (Array.isArray(node)) {
        for (const child of node) {
          stack.push(child);
        }
        continue;
      }
      if (!isRecord(node)) {
        continue;
      }
      const entry = entryFromTile(node);
      if (entry && !collected.has(entry.sourceId)) {
        collected.set(entry.sourceId, entry);
        added += 1;
        continue;
      }
      for (const key of Object.keys(node)) {
        const child = node[key];
        if (child !== undefined && (Array.isArray(child) || isRecord(child))) {
          stack.push(child);
        }
      }
    }
    return { added };
  };

  interface ApolloDevtoolsClient {
    cache?: { extract?: () => JsonValue };
  }

  const isApolloClient = (value: unknown): value is ApolloDevtoolsClient =>
    isRecord(value);

  const readApolloSSR = (): JsonValue | null => {
    try {
      const sym = Symbol.for("ApolloSSRDataTransport");
      const transport: unknown = Object.getOwnPropertyDescriptor(
        globalThis,
        sym,
      )?.value;
      return isWalkable(transport) ? transport : null;
    } catch {
      return null;
    }
  };

  const readApolloCache = (): JsonValue | null => {
    try {
      const client: unknown = Object.getOwnPropertyDescriptor(
        globalThis,
        "__APOLLO_CLIENT__",
      )?.value;
      const extracted = isApolloClient(client)
        ? client.cache?.extract?.()
        : undefined;
      return extracted ?? null;
    } catch {
      return null;
    }
  };

  const collectFromDom = (): IngestResult => {
    let added = 0;
    const anchors = Array.from(
      document.querySelectorAll<HTMLAnchorElement>('a[href*="/e/"]'),
    );
    for (const a of anchors) {
      let id: string | null = null;
      try {
        const u = new URL(a.href, location.origin);
        id = u.pathname.match(/\/e\/(\d+)/)?.[1] ?? null;
      } catch {
        /** A malformed link leaves `id` null and is skipped. */
      }
      if (!id) {
        continue;
      }
      if (collected.has(id)) {
        continue;
      }

      const card =
        a.closest("article, li, [class*='Tile'], [class*='tile']") ?? a;
      const img = card.querySelector<HTMLImageElement>("img");
      const src = img?.currentSrc ?? img?.src ?? undefined;
      const mediaUrl =
        src !== undefined && !src.startsWith("data:")
          ? upgradeCosmosImage(src)
          : undefined;
      const title = img?.alt?.trim() || undefined;
      const hasVideo = !!card.querySelector("video, [data-type='video']");

      const entry: CosmosEntry = {
        sourceId: id,
        url: `https://www.cosmos.so/e/${id}`,
      };
      if (title) entry.title = title;
      if (mediaUrl) {
        entry.mediaUrl = mediaUrl;
        entry.mediaUrls = [{ url: mediaUrl, type: "image" }];
        entry.mediaType = "image";
      } else {
        entry.mediaType = hasVideo ? "video" : "link";
      }
      collected.set(id, entry);
      added += 1;
    }
    return { added };
  };

  const ingestAll = (): void => {
    const ssr = readApolloSSR();
    if (ssr) walk(ssr);
    const cache = readApolloCache();
    if (cache) walk(cache);
    collectFromDom();
  };

  const freshEntries = (): Array<CosmosEntry> => {
    const out: Array<CosmosEntry> = [];
    for (const [id, e] of collected) {
      if (known.has(id)) continue;
      out.push(e);
    }
    return out;
  };

  interface HarvestStats {
    phase: "hydrate" | "scroll";
    collected: number;
    fresh: number;
    scrolls: number;
    updatedAt: number;
  }

  const stats: HarvestStats = {
    phase: "hydrate",
    collected: 0,
    fresh: 0,
    scrolls: 0,
    updatedAt: Date.now(),
  };
  Object.assign(globalThis, { __pondHarvestStats: stats });
  const publishStats = (phase: HarvestStats["phase"]): void => {
    stats.phase = phase;
    stats.collected = collected.size;
    let fresh = 0;
    for (const id of collected.keys()) if (!known.has(id)) fresh += 1;
    stats.fresh = fresh;
    stats.updatedAt = Date.now();
  };

  const hydrateDeadline = Date.now() + 20_000;
  while (Date.now() < hydrateDeadline) {
    if (
      document.querySelector('a[href*="/e/"]') ||
      readApolloSSR() ||
      readApolloCache()
    ) {
      break;
    }
    publishStats("hydrate");
    await new Promise((r) => {
      setTimeout(r, 250);
    });
  }
  ingestAll();
  publishStats("scroll");

  const countFresh = (): number => {
    let n = 0;
    for (const id of collected.keys()) if (!known.has(id)) n += 1;
    return n;
  };

  const earlyStopEnabled = known.size > 0;
  const STOP_AFTER_KNOWN_SCROLLS = 3;
  let knownScrollStreak = 0;
  let lastFresh = countFresh();

  const scrollDeadline = Date.now() + args.scrollDeadlineMs;
  let stable = 0;
  let lastSize = collected.size;
  while (Date.now() < scrollDeadline) {
    window.scrollBy({
      top: window.innerHeight * 0.9,
      behavior: "instant",
    });
    await new Promise((r) => {
      setTimeout(r, 700 + Math.random() * 300);
    });
    stats.scrolls += 1;
    ingestAll();
    publishStats("scroll");
    const grew = collected.size !== lastSize;
    const freshNow = countFresh();
    if (earlyStopEnabled && grew && freshNow === lastFresh) {
      knownScrollStreak += 1;
      if (knownScrollStreak >= STOP_AFTER_KNOWN_SCROLLS) {
        return { ok: true, entries: freshEntries(), reachedEnd: true };
      }
    } else if (freshNow !== lastFresh) {
      knownScrollStreak = 0;
    }
    lastFresh = freshNow;
    if (collected.size === lastSize) {
      stable += 1;
      if (stable >= 5) {
        return {
          ok: true,
          entries: freshEntries(),
          reachedEnd: true,
        };
      }
    } else {
      stable = 0;
      lastSize = collected.size;
    }
  }

  return {
    ok: true,
    entries: freshEntries(),
    reachedEnd: false,
  };
}
