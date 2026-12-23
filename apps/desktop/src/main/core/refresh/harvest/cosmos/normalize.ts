/// <reference lib="dom" />

import type { MediaType } from "@pond/schema/db";
import type { BrowserValidators } from "../lib/browser-validation";

interface CosmosElementPageMedia {
  url: string;
  type: MediaType;
  poster?: string;
}

interface CosmosElementPageMeta {
  authorUrl?: string;
  authorAvatar?: string;
  lang?: string;
}

export interface CosmosElementPage {
  title?: string;
  description?: string;
  author?: string;
  lang?: string;
  mediaUrl?: string;
  mediaUrls?: Array<CosmosElementPageMedia>;
  mediaType?: MediaType;
  meta?: CosmosElementPageMeta;
}

/** Cosmos's own object for an element, a `MediaElementTile` or `WebsiteElementTile` from its GraphQL API, read into what a Save needs. */
export interface CosmosTileElement {
  sourceId: string;
  url: string;
  title?: string;
  description?: string;
  /** `@username`, or the full name when the tile has no username. */
  author?: string;
  authorName?: string;
  authorUrl?: string;
  authorAvatar?: string;
  mediaUrl?: string;
  mediaUrls?: Array<CosmosElementPageMedia>;
  mediaType: MediaType;
  createdAt?: string;
}

interface CosmosTileMedia {
  mediaUrl?: string;
  poster?: string;
  type: MediaType;
}

interface CosmosJsonRecord {
  [key: string]: CosmosJsonValue;
}

type CosmosJsonValue =
  | string
  | number
  | boolean
  | null
  | Array<CosmosJsonValue>
  | CosmosJsonRecord;

/** Runs in the page as well as in main, so it reads everything through `validators` and never throws. */
export function inPageCosmosNormalize(validators: BrowserValidators) {
  function extractElementId(href: string): string | null {
    try {
      const u = new URL(href, location.origin);
      return u.pathname.match(/\/e\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
    } catch {
      return null;
    }
  }

  /** cdn.cosmos.so sits behind Cloudflare image resizing; strip `w`/`h`/`q`/`dpr` params to fetch the full-resolution source while keeping `format`. */
  function upgradeCosmosImage(src: string): string {
    try {
      const u = new URL(src, "https://www.cosmos.so");
      if (!/(^|\.)cosmos\.so$/i.test(u.hostname)) return src;
      if (!u.hostname.startsWith("cdn.")) return src;
      for (const key of [
        "w",
        "h",
        "width",
        "height",
        "q",
        "quality",
        "dpr",
        "fit",
        "blur",
      ]) {
        u.searchParams.delete(key);
      }
      return u.toString();
    } catch {
      return src;
    }
  }

  function extractElementPageMeta(): CosmosElementPage | null {
    const out: CosmosElementPage = {};
    const meta: CosmosElementPageMeta = {};

    const titleEl = document.querySelector<HTMLElement>(
      "[class*='title' i], [class*='Title'], h1, h2",
    );
    const title = titleEl?.textContent?.trim();
    if (title) out.title = title;

    const descEl = document.querySelector<HTMLElement>(
      "[class*='description' i], [class*='Description'], [class*='caption' i]",
    );
    const desc = descEl?.textContent?.trim();
    if (desc) {
      out.description = desc.length > 4000 ? `${desc.slice(0, 4000)}…` : desc;
    }

    const authorEl = document.querySelector<HTMLElement>(
      "[class*='author' i], [class*='Author'], [class*='user' i] a",
    );
    if (authorEl?.textContent?.trim()) {
      out.author = authorEl.textContent.trim();
      const link = authorEl.closest("a") ?? authorEl.querySelector("a");
      if (link) {
        const href = link.getAttribute("href");
        if (href) {
          meta.authorUrl = href.startsWith("http")
            ? href
            : `https://www.cosmos.so${href}`;
        }
      }
    }

    const avatarImg = document.querySelector<HTMLImageElement>(
      "[class*='avatar' i] img, [class*='Avatar'] img",
    );
    if (avatarImg?.src) meta.authorAvatar = avatarImg.src;

    const ogImage = document.querySelector<HTMLMetaElement>(
      'meta[property="og:image"]',
    );
    const ogImageRaw = ogImage?.content?.trim();
    const ogImageUrl =
      ogImageRaw && !ogImageRaw.startsWith("data:")
        ? upgradeCosmosImage(ogImageRaw)
        : undefined;
    if (ogImageUrl) {
      out.mediaUrl = ogImageUrl;
      out.mediaUrls = [{ url: ogImageUrl, type: "image" }];
      out.mediaType = "image";
    }

    const video = document.querySelector<HTMLVideoElement>("video");
    if (video?.src) {
      const poster = video.poster || ogImageUrl || out.mediaUrl;
      out.mediaUrl = poster || video.src;
      const entry: CosmosElementPageMedia = { url: video.src, type: "video" };
      if (poster) entry.poster = poster;
      out.mediaUrls = [entry];
      out.mediaType = "video";
    }

    const ogTitle = document.querySelector<HTMLMetaElement>(
      'meta[property="og:title"]',
    );
    if (!out.title && ogTitle?.content) out.title = ogTitle.content.trim();

    const lang = document.documentElement.lang?.trim();
    if (lang) {
      out.lang = lang;
      meta.lang = lang;
    }

    if (Object.keys(meta).length > 0) out.meta = meta;
    if (!out.title && !out.description && !out.mediaUrl) return null;
    return out;
  }

  const isRecord = (
    value: CosmosJsonValue | undefined,
  ): value is CosmosJsonRecord => validators.object.safeParse(value).success;
  const asText = (value: CosmosJsonValue | undefined): string | undefined =>
    validators.text.safeParse(value).data;
  const asNumber = (value: CosmosJsonValue | undefined): number | undefined =>
    validators.number.safeParse(value).data;

  function pickString(
    record: CosmosJsonRecord,
    keys: Array<string>,
  ): string | undefined {
    for (const k of keys) {
      const v = asText(record[k]);
      if (v !== undefined && v.trim().length > 0) return v.trim();
    }
    return undefined;
  }

  function readElementId(record: CosmosJsonRecord): string | null {
    const candidates = [
      record.id,
      record.elementId,
      record.element_id,
      record.nodeId,
    ];
    for (const c of candidates) {
      const numeric = asNumber(c);
      if (numeric !== undefined && Number.isInteger(numeric) && numeric > 0) {
        return String(numeric);
      }
      const text = asText(c);
      if (text !== undefined && /^\d+$/.test(text) && text !== "0") return text;
    }
    return null;
  }

  function detectMediaTypeFromUrl(url: string): "image" | "video" | undefined {
    if (/\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url)) return "video";
    if (/\.(jpe?g|png|gif|webp|avif)(\?|$)/i.test(url)) return "image";
    return undefined;
  }

  function mediaFromTile(tile: CosmosJsonRecord): CosmosTileMedia {
    const media = tile.media;
    if (!isRecord(media)) {
      return { type: "link" };
    }
    const typename = String(asText(media.__typename) ?? "").toLowerCase();
    if (typename.includes("video")) {
      const mux = isRecord(media.mux) ? media.mux : undefined;
      const thumbnail = isRecord(media.thumbnail) ? media.thumbnail : undefined;
      const playback =
        asText(mux?.mp4Url) ||
        asText(mux?.playbackUrl) ||
        asText(media.url) ||
        undefined;
      const poster = asText(thumbnail?.url) || asText(media.url) || undefined;
      return { mediaUrl: playback, poster, type: "video" };
    }
    if (typename.includes("animated")) {
      const video = isRecord(media.video) ? media.video : undefined;
      const videoUrl = asText(video?.url);
      const stillUrl = asText(media.url);
      return {
        mediaUrl: videoUrl ?? stillUrl,
        poster: stillUrl,
        type: videoUrl ? "video" : "image",
      };
    }
    const staticUrl = asText(media.url);
    const guessed = staticUrl ? detectMediaTypeFromUrl(staticUrl) : undefined;
    return { mediaUrl: staticUrl, type: guessed ?? "image" };
  }

  function titleFromTile(tile: CosmosJsonRecord): string | undefined {
    const websiteTitle = pickString(tile, ["websiteTitle"]);
    if (websiteTitle) return websiteTitle;
    const cap = isRecord(tile.generatedCaption)
      ? tile.generatedCaption
      : undefined;
    const capText = cap ? pickString(cap, ["text"]) : undefined;
    if (capText) {
      const cleaned = capText.replaceAll(/<\/?n>/g, "").trim();
      if (cleaned.length > 0) return cleaned;
    }
    /** Cosmos titles a product's page the same way. */
    const product = isRecord(tile.product) ? tile.product : undefined;
    const name = product ? pickString(product, ["name"]) : undefined;
    const brand = isRecord(product?.brand)
      ? pickString(product.brand, ["name"])
      : undefined;
    return name && brand ? `${name} - ${brand}` : name;
  }

  /** Reads one element tile; anything that is not one reads as null. */
  function elementFromTile(value: CosmosJsonValue): CosmosTileElement | null {
    if (!isRecord(value)) return null;
    const tile = value;
    const typename = asText(tile.__typename) ?? "";
    if (!/elementtile/i.test(typename)) return null;
    const id = readElementId(tile);
    if (!id) return null;

    const out: CosmosTileElement = {
      sourceId: id,
      url: asText(tile.shareUrl) || `https://www.cosmos.so/e/${id}`,
      mediaType: "link",
    };
    const title = titleFromTile(tile);
    if (title) out.title = title;
    const description = pickString(tile, ["websiteDescription"]);
    if (description) {
      out.description =
        description.length > 4000
          ? `${description.slice(0, 4000)}…`
          : description;
    }

    const source = isRecord(tile.source) ? tile.source : undefined;
    const author = source && isRecord(source.author) ? source.author : null;
    if (author) {
      const username = pickString(author, ["username"]);
      const fullName = pickString(author, ["fullName"]);
      const name = username
        ? username.startsWith("@")
          ? username
          : `@${username}`
        : fullName;
      if (name) out.author = name;
      if (username && fullName) out.authorName = fullName;
      const profileUrl = pickString(author, ["profileUrl"]);
      if (profileUrl) out.authorUrl = profileUrl;
      const avatarUrl = pickString(author, ["avatarUrl"]);
      if (avatarUrl) out.authorAvatar = avatarUrl;
    }

    const media = mediaFromTile(tile);
    if (media.mediaUrl) {
      const url =
        media.type === "image"
          ? upgradeCosmosImage(media.mediaUrl)
          : media.mediaUrl;
      const entry: CosmosElementPageMedia = { url, type: media.type };
      if (media.poster) entry.poster = upgradeCosmosImage(media.poster);
      out.mediaUrl = url;
      out.mediaUrls = [entry];
      out.mediaType = media.type;
    }
    const createdAt = asText(tile.createdAt);
    if (createdAt !== undefined) out.createdAt = createdAt;
    return out;
  }

  return {
    extractElementId,
    extractElementPageMeta,
    elementFromTile,
    upgradeCosmosImage,
  };
}
