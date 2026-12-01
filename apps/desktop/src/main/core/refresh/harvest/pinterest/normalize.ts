/// <reference lib="dom" />

import type { MediaType } from "@pond/schema/db";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import type { BrowserValidators } from "../lib/browser-validation";

export interface PinterestMedia {
  url: string;
  type: MediaType;
  poster?: string;
}

export interface PinterestPinMeta {
  authorName?: string;
  authorUrl?: string;
  authorAvatar?: string;
  boardName?: string;
  lang?: string;
}

export interface PinterestPinPage {
  title?: string;
  description?: string;
  author?: string;
  lang?: string;
  mediaUrl?: string;
  mediaUrls?: Array<PinterestMedia>;
  mediaType?: MediaType;
  /** Browser expressions cannot import the shared carousel parser, so the hydrated carousel is parsed in the main process. */
  carousel?: JsonValue;
  meta?: PinterestPinMeta;
}

export function inPagePinterestNormalize(validators: BrowserValidators) {
  function extractPinId(href: string): string | null {
    try {
      const u = new URL(href, location.origin);
      return u.pathname.match(/\/pin\/(\d+)/)?.[1] ?? null;
    } catch {
      return null;
    }
  }

  function isRecord(value: JsonValue | undefined): value is JsonObject {
    return validators.object.safeParse(value).success;
  }

  function isUnknownRecord(value: unknown): value is JsonObject {
    return validators.object.safeParse(value).success;
  }

  function text(value: JsonValue | undefined): string | undefined {
    const parsed = validators.text.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  }

  function findHydratedPin(pins: JsonObject, pinId: string): JsonObject | null {
    const direct = pins[pinId];
    if (isRecord(direct)) return direct;
    for (const value of Object.values(pins)) {
      if (isRecord(value) && text(value.id) === pinId) return value;
    }
    return null;
  }

  function extractCarousel(): JsonValue | undefined {
    const pinId = extractPinId(location.pathname);
    const json = document.getElementById?.(
      "__PWS_INITIAL_PROPS__",
    )?.textContent;
    if (!pinId || !json) return undefined;
    try {
      const parsed: unknown = JSON.parse(json);
      if (!isUnknownRecord(parsed)) return undefined;
      if (!isRecord(parsed.initialReduxState)) return undefined;
      if (!isRecord(parsed.initialReduxState.pins)) return undefined;
      const pin = findHydratedPin(parsed.initialReduxState.pins, pinId);
      if (!pin) return undefined;
      const carousel = pin.carousel_data ?? pin.carouselData;
      return isRecord(carousel) ? carousel : undefined;
    } catch {
      return undefined;
    }
  }

  function extractPinPageMeta(): PinterestPinPage | null {
    const out: PinterestPinPage = {};
    const meta: PinterestPinMeta = {};

    const getMeta = (selectors: ReadonlyArray<string>): string | undefined => {
      for (const sel of selectors) {
        const el = document.querySelector<HTMLMetaElement>(sel);
        const value = el?.content?.trim();
        if (value) return value;
      }
      return undefined;
    };

    const titleEl = document.querySelector<HTMLElement>(
      '[data-test-id="pin-title"], [data-test-id="pinTitle"], h1',
    );
    const title =
      titleEl?.textContent?.trim() ||
      getMeta([
        'meta[property="og:title"]',
        'meta[name="twitter:title"]',
        'meta[name="title"]',
      ]);
    if (title) {
      const cleaned = title.replace(/\s+\|\s+Pinterest\s*$/i, "").trim();
      if (cleaned) out.title = cleaned;
    }

    const descEl = document.querySelector<HTMLElement>(
      '[data-test-id="truncated-description"], [data-test-id="pin-description"], [data-test-id="richPinInformation"]',
    );
    const desc =
      descEl?.textContent?.trim() ||
      getMeta([
        'meta[property="og:description"]',
        'meta[name="twitter:description"]',
        'meta[name="description"]',
      ]);
    if (desc) {
      out.description = desc.length > 4000 ? `${desc.slice(0, 4000)}…` : desc;
    }

    const pinnerLink = document.querySelector<HTMLAnchorElement>(
      '[data-test-id="pin-creator-profile"] a, [data-test-id="pinner-name"] a',
    );
    if (pinnerLink) {
      const name = pinnerLink.textContent?.trim();
      if (name) {
        out.author = name;
        meta.authorName = name;
      }
      const href = pinnerLink.getAttribute("href");
      if (href) {
        meta.authorUrl = href.startsWith("http")
          ? href
          : `https://www.pinterest.com${href}`;
      }
    } else {
      const ogAuthor = getMeta([
        'meta[name="pinterestapp:pinner"]',
        'meta[property="article:author"]',
      ]);
      if (ogAuthor) {
        out.author = ogAuthor;
        meta.authorName = ogAuthor;
      }
    }

    const avatarImg = document.querySelector<HTMLImageElement>(
      '[data-test-id="pin-creator-profile"] img, [data-test-id="pinner-avatar"] img',
    );
    if (avatarImg?.src) meta.authorAvatar = avatarImg.src;

    const boardLink = document.querySelector<HTMLAnchorElement>(
      '[data-test-id="board-name"] a, [data-test-id="board-link"]',
    );
    if (boardLink?.textContent?.trim()) {
      meta.boardName = boardLink.textContent.trim();
    } else {
      const ogBoard = getMeta(['meta[name="pinterestapp:pinboard"]']);
      if (ogBoard) meta.boardName = ogBoard;
    }

    const carousel = extractCarousel();
    if (carousel) out.carousel = carousel;

    const mainImg = document.querySelector<HTMLImageElement>(
      '[data-test-id="pin-closeup-image"] img, [data-test-id="pinImg"], img[src*="pinimg.com"]',
    );
    const domImgSrc = mainImg?.src ?? mainImg?.currentSrc;
    const ogImage = getMeta([
      'meta[property="og:image"]',
      'meta[name="twitter:image"]',
      'meta[name="twitter:image:src"]',
    ]);
    const imgSrc = domImgSrc || ogImage;
    if (imgSrc) {
      out.mediaUrl = imgSrc;
      out.mediaUrls = [{ url: imgSrc, type: "image" }];
      out.mediaType = "image";
    }

    const video = document.querySelector<HTMLVideoElement>("video");
    const ogVideo = getMeta([
      'meta[property="og:video"]',
      'meta[property="og:video:url"]',
      'meta[property="og:video:secure_url"]',
    ]);
    const videoSrc =
      video?.src || video?.querySelector("source")?.src || ogVideo || "";
    if (videoSrc) {
      const poster = video?.poster || imgSrc || undefined;
      const clip: PinterestMedia = { url: videoSrc, type: "video" };
      if (poster) clip.poster = poster;
      out.mediaUrl = poster || videoSrc;
      out.mediaUrls = [clip];
      out.mediaType = "video";
    }

    const lang = document.documentElement.lang?.trim();
    if (lang) {
      out.lang = lang;
      meta.lang = lang;
    }

    if (Object.keys(meta).length > 0) out.meta = meta;
    if (!out.title && !out.description && !out.mediaUrl) return null;
    return out;
  }

  return { extractPinId, extractPinPageMeta };
}
