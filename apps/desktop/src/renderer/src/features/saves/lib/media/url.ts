import { THUMBNAIL_CACHE_VERSION } from "@shared/media-index";
import { mediaHost } from "@shared/media-library";
import type { Save, SaveFile } from "@/features/saves/types";
import { mediaLibraryKey } from "@/shared/lib/library-scope";

/** Encodes each path segment so spaces, `#`, `?`, and `%` survive the pond:// URL. */
export function pondFileUrl(
  saveId: string,
  filePath: string,
  libraryKey: string | null = mediaLibraryKey(),
): string {
  const path = filePath.split("/").map(encodeURIComponent).join("/");
  return `pond://${mediaHost(saveId, libraryKey)}/${path}`;
}

export function buildPondUrl(
  saveId: string,
  file: SaveFile,
  libraryKey: string | null = mediaLibraryKey(),
): string {
  const base = pondFileUrl(saveId, file.path, libraryKey);
  const bust = cacheBuster(file);
  return bust ? `${base}?v=${bust}` : base;
}

/** Buckets hold the thumbnail cache to a few sizes per file rather than one per zoom step. */
const THUMB_BUCKETS = [256, 384, 512, 768, 1024] as const;
const THUMB_MAX = 1536;
/** Main clamps `tw` to 2048, so the sharpest step stops there. */
const SHARPER_BUCKETS = [...THUMB_BUCKETS, THUMB_MAX, 2048] as const;

function screenPixelRatio(): number {
  return globalThis.devicePixelRatio || 1;
}

export function thumbUrlFor(
  url: string,
  cssWidth: number | undefined,
  pixelRatio = screenPixelRatio(),
): string {
  const width = thumbnailWidth(cssWidth, pixelRatio);
  return width ? withThumbWidth(url, width) : url;
}

/** A thumbnail at exactly this many device px, for renderers with fixed texture tiers rather than card buckets. */
export function exactThumbUrlFor(url: string, devicePx: number): string {
  const width = Math.round(devicePx);
  return width > 0 ? withThumbWidth(url, width) : url;
}

/** One bucket above `thumbUrlFor`, so Quality sharpens a card without decoding its original. */
export function sharperThumbUrlFor(
  url: string,
  cssWidth: number | undefined,
  pixelRatio = screenPixelRatio(),
): string {
  const width = thumbnailWidth(cssWidth, pixelRatio);
  if (!width) {
    return url;
  }
  const sharper = SHARPER_BUCKETS.find((bucket) => bucket > width) ?? width;
  return withThumbWidth(url, sharper);
}

function withThumbWidth(url: string, width: number): string {
  return `${url}${url.includes("?") ? "&" : "?"}tw=${width}&tv=${THUMBNAIL_CACHE_VERSION}`;
}

/** Waits for a renderer-safe WebP when Chromium cannot decode the original. */
export function previewUrlFor(url: string, width = 2048): string {
  return `${url}${url.includes("?") ? "&" : "?"}preview=${width}&tv=${THUMBNAIL_CACHE_VERSION}`;
}

export function previewThumbUrlFor(
  url: string,
  cssWidth: number | undefined,
): string {
  return previewUrlFor(url, thumbnailWidth(cssWidth) ?? 1024);
}

function thumbnailWidth(
  cssWidth: number | undefined,
  pixelRatio = screenPixelRatio(),
): number | null {
  if (!cssWidth || cssWidth <= 0) {
    return null;
  }
  const wanted = cssWidth * pixelRatio;
  return THUMB_BUCKETS.find((bucket) => bucket >= wanted) ?? THUMB_MAX;
}

export function pickAuthorAvatarUrl(save: Save): string | null {
  const local = (save.files ?? []).find((f) => f.kind === "avatar");
  if (local) return buildPondUrl(save.id, local);

  const url = save.rawJson?.capture?.author?.avatarUrl;
  return url && url.trim().length > 0 ? url : null;
}

export function pickSourceIconUrl(save: Save): string | null {
  const local = (save.files ?? []).find((f) => f.kind === "source_icon");
  if (local) return buildPondUrl(save.id, local);

  const url = save.rawJson?.capture?.extras?.faviconUrl;
  return url && url.trim().length > 0 ? url : null;
}

function cacheBuster(file: SaveFile): string | null {
  if (file.sha256 && file.sha256.length >= 8) {
    return file.sha256.slice(0, 12);
  }
  return null;
}
