import type { MediaType } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import type { Capture, CaptureMedia, CaptureMetrics } from "@pond/schema/raw";
import { arenaLinkUrl } from "@shared/web-page-save";
import log from "electron-log/main.js";
import { z } from "zod";
import { governedSave } from "../../../pipeline/request-pace";
import type { PublicFetch, RequestPace } from "../../../pipeline/request-pace";

interface ArenaChannelInfo {
  id?: string;
  title?: string;
  slug?: string;
  href?: string;
}

const API_BASE = "https://api.are.na/v2";
const REQUEST_TIMEOUT_MS = 15_000;

interface ArenaApiFailure {
  ok: false;
  status: number;
  reason: "not_found" | "rate_limited" | "unauthorized" | "network" | "timeout";
}

type ArenaApiResult<T> = { ok: true; value: T } | ArenaApiFailure;

async function fetchJson<T>(
  url: string,
  schema: z.ZodType<T>,
  pace: RequestPace,
  request: PublicFetch,
): Promise<ArenaApiResult<T>> {
  let res: Response;
  try {
    res = await pace(() =>
      request(url, {
        credentials: "omit",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason =
      error instanceof Error && error.name === "TimeoutError"
        ? "timeout"
        : "network";
    log.warn("[pond arena:api]", reason, url, message);
    return { ok: false, status: 0, reason };
  }

  if (res.status === 429) {
    return { ok: false, status: 429, reason: "rate_limited" };
  }
  if (res.status === 404) {
    return { ok: false, status: 404, reason: "not_found" };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, reason: "unauthorized" };
  }
  if (!res.ok) {
    log.warn("[pond arena:api] non-ok", res.status, url);
    return { ok: false, status: res.status, reason: "network" };
  }
  try {
    return { ok: true, value: schema.parse(await res.json()) };
  } catch (error) {
    log.warn("[pond arena:api] bad json", url, error);
    return { ok: false, status: res.status, reason: "network" };
  }
}

const OptionalText = z.string().optional().catch(undefined);
const OptionalCount = z.number().optional().catch(undefined);
const OptionalIdentifier = z
  .union([z.number(), z.string()])
  .optional()
  .catch(undefined);

const ArenaImageVariantSchema = z
  .object({ url: OptionalText })
  .optional()
  .catch(undefined);

const ArenaChannelLiteSchema = z
  .object({
    id: OptionalIdentifier,
    title: OptionalText,
    slug: OptionalText,
    href: OptionalText,
  })
  .nullable()
  .catch(null);

export const ArenaBlockSchema = z
  .object({
    id: OptionalIdentifier,
    class: OptionalText,
    title: OptionalText,
    generated_title: OptionalText,
    description: OptionalText,
    content: OptionalText,
    created_at: OptionalText,
    image: z
      .object({
        original: z
          .object({
            url: OptionalText,
            width: OptionalCount,
            height: OptionalCount,
          })
          .optional()
          .catch(undefined),
        large: ArenaImageVariantSchema,
        display: ArenaImageVariantSchema,
        thumb: ArenaImageVariantSchema,
      })
      .optional()
      .catch(undefined),
    user: z
      .object({
        full_name: OptionalText,
        slug: OptionalText,
        avatar: OptionalText,
        avatar_image: z
          .object({ thumb: OptionalText, display: OptionalText })
          .optional()
          .catch(undefined),
      })
      .optional()
      .catch(undefined),
    source: z.object({ url: OptionalText }).optional().catch(undefined),
    attachment: z.object({ url: OptionalText }).optional().catch(undefined),
    embed: z.object({ url: OptionalText }).optional().catch(undefined),
    connections: z.object({ count: OptionalCount }).optional().catch(undefined),
    connections_count: OptionalCount,
    comment_count: OptionalCount,
    channels: z.array(ArenaChannelLiteSchema).optional().catch(undefined),
  })
  .catch({});

export type ArenaBlock = z.infer<typeof ArenaBlockSchema>;

const ArenaRichTextSchema = z
  .object({ markdown: OptionalText })
  .optional()
  .catch(undefined);

/** A block as the v3 lists return it: the v2 block's own values under other names, without its channels. */
const ArenaListBlockSchema = z.object({
  id: OptionalIdentifier,
  type: OptionalText,
  state: OptionalText,
  title: OptionalText,
  description: ArenaRichTextSchema,
  content: ArenaRichTextSchema,
  created_at: OptionalText,
  comment_count: OptionalCount,
  image: z
    .object({ src: OptionalText, width: OptionalCount, height: OptionalCount })
    .optional()
    .catch(undefined),
  user: z
    .object({ name: OptionalText, slug: OptionalText, avatar: OptionalText })
    .optional()
    .catch(undefined),
  source: z.object({ url: OptionalText }).optional().catch(undefined),
  attachment: z.object({ url: OptionalText }).optional().catch(undefined),
  embed: z.object({ url: OptionalText }).optional().catch(undefined),
});

/**
 * Reads a list row with the parser a single block uses, or null when the block still needs its own request: a Link
 * block is the page it links to, and Are.na is still reading one that isn't `available` or has no image yet.
 */
export function captureFromListBlock(row: JsonValue): Capture | null {
  const parsed = ArenaListBlockSchema.safeParse(row);
  if (!parsed.success || parsed.data.state !== "available") return null;
  const { type, description, content, image, user, ...block } = parsed.data;
  if (type === "Image" && !image?.src) return null;
  const capture = captureFromBlock({
    ...block,
    class: type === "Embed" ? "Media" : type,
    generated_title: "Untitled",
    description: description?.markdown,
    content: content?.markdown,
    image: image && {
      original: { url: image.src, width: image.width, height: image.height },
    },
    user: user && {
      full_name: user.name,
      slug: user.slug,
      avatar: user.avatar,
    },
  });
  return capture && !arenaLinkUrl(capture) ? capture : null;
}

function fetchArenaBlock(
  blockId: string,
  signal?: AbortSignal,
  request: PublicFetch = fetch,
): Promise<ArenaApiResult<ArenaBlock>> {
  const url = `${API_BASE}/blocks/${encodeURIComponent(blockId)}`;
  return governedSave("arena", signal, (pace) =>
    fetchJson(url, ArenaBlockSchema, pace, request),
  );
}

interface ArenaPickedMedia {
  url: string | null;
  width: number | null;
  height: number | null;
  type: MediaType;
  poster: string | null;
  embedUrl: string | null;
  attachmentUrl: string | null;
}

function pickMediaUrlAndDims(block: ArenaBlock): ArenaPickedMedia {
  const original = block.image?.original ?? null;
  const originalUrl = original?.url ?? null;
  const largeUrl = block.image?.large?.url ?? null;
  const displayUrl = block.image?.display?.url ?? null;
  const thumbUrl = block.image?.thumb?.url ?? null;
  const cls = (block.class ?? "").toLowerCase();

  const poster = originalUrl ?? largeUrl ?? displayUrl ?? thumbUrl ?? null;
  const width = original?.width ?? null;
  const height = original?.height ?? null;

  if (cls === "media") {
    const embedUrl = block.embed?.url ?? null;
    return {
      url: poster,
      width,
      height,
      type: "video",
      poster,
      embedUrl,
      attachmentUrl: null,
    };
  }
  if (poster) {
    return {
      url: poster,
      width,
      height,
      type: "image",
      poster: null,
      embedUrl: null,
      attachmentUrl: null,
    };
  }
  if (block.attachment?.url) {
    return {
      url: null,
      width: null,
      height: null,
      type: "link",
      poster: null,
      embedUrl: null,
      attachmentUrl: block.attachment.url,
    };
  }
  return {
    url: null,
    width: null,
    height: null,
    type: "link",
    poster: null,
    embedUrl: null,
    attachmentUrl: null,
  };
}

function channelsFromBlock(block: ArenaBlock): Array<ArenaChannelInfo> {
  const out: Array<ArenaChannelInfo> = [];
  const seen = new Set<string>();
  for (const c of block.channels ?? []) {
    if (!c) {
      continue;
    }
    const id = c.id !== undefined ? String(c.id) : undefined;
    const key = id ?? c.slug ?? c.title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const entry: ArenaChannelInfo = {};
    if (id) entry.id = id;
    if (c.title !== undefined) entry.title = c.title;
    if (c.slug !== undefined) entry.slug = c.slug;
    if (c.href !== undefined) entry.href = c.href;
    if (Object.keys(entry).length > 0) out.push(entry);
  }
  return out;
}

function clampDescription(value: string): string {
  return value.length > 4000 ? `${value.slice(0, 4000)}…` : value;
}

type ArenaExtras = {
  blockClass?: string;
  channels?: Array<ArenaChannelInfo>;
};

type ArenaCaptureResult =
  | { ok: true; capture: Capture }
  | { ok: false; reason: string };

interface ArenaCaptureDeps {
  fetchBlock: typeof fetchArenaBlock;
  extractPage: (url: URL, signal?: AbortSignal) => Promise<Capture>;
}

async function extractWebPage(
  url: URL,
  signal?: AbortSignal,
): Promise<Capture> {
  const { WebPageExtractor } =
    await import("../../../pipeline/extractors/sources/web");
  return new WebPageExtractor().extract({ url, signal });
}

const defaultDeps: ArenaCaptureDeps = {
  fetchBlock: fetchArenaBlock,
  extractPage: extractWebPage,
};

export async function fetchArenaCapture(
  args: { sourceId: string; signal?: AbortSignal; request?: PublicFetch },
  deps: ArenaCaptureDeps = defaultDeps,
): Promise<ArenaCaptureResult> {
  const fetched = await deps.fetchBlock(
    args.sourceId,
    args.signal,
    args.request,
  );
  if (!fetched.ok) return { ok: false, reason: fetched.reason };

  const capture = captureFromBlock(fetched.value);
  if (!capture) return { ok: false, reason: "no_match" };
  return {
    ok: true,
    capture: await withLinkedPageCapture(
      capture,
      args.signal,
      deps.extractPage,
    ),
  };
}

export async function withLinkedPageCapture(
  capture: Capture,
  signal?: AbortSignal,
  extractPage: ArenaCaptureDeps["extractPage"] = extractWebPage,
): Promise<Capture> {
  const linkUrl = arenaLinkUrl(capture);
  if (!linkUrl) return capture;
  try {
    const page = await extractPage(new URL(linkUrl), signal);
    return withLinkedPage(capture, page);
  } catch (error) {
    signal?.throwIfAborted();
    log.info(
      "[pond arena:api] linked page unavailable, keeping block preview",
      linkUrl,
      error instanceof Error ? error.message : String(error),
    );
    return capture;
  }
}

/** Block fields win because you may have edited them on Are.na; the page fills what the block lacks. */
function withLinkedPage(block: Capture, page: Capture): Capture {
  const merged: Capture = {
    ...block,
    media: linkedPageMedia(block, page),
    extras: { ...page.extras, ...block.extras },
  };
  const title = block.title ?? page.title;
  if (title) merged.title = title;
  const description = block.description ?? page.description;
  if (description) merged.description = clampDescription(description);
  const author = block.author ?? page.author;
  if (author) merged.author = author;
  const publishedAt = block.publishedAt ?? page.publishedAt;
  if (publishedAt) merged.publishedAt = publishedAt;
  return merged;
}

/** A page without a cover image falls back to its favicon; Are.na's screenshot of the page shows more. */
function linkedPageMedia(block: Capture, page: Capture): Array<CaptureMedia> {
  const cover = page.media[0];
  if (cover && cover.url !== page.extras?.faviconUrl) return page.media;
  return block.media.length > 0 ? block.media : page.media;
}

export function captureFromBlock(block: ArenaBlock): Capture | null {
  const id = block.id !== undefined ? String(block.id) : null;
  if (!id) {
    return null;
  }

  const arenaUrl = `https://www.are.na/block/${id}`;

  const title =
    pickNonEmpty(block.title) ?? pickNonEmpty(block.generated_title);

  const description =
    pickNonEmpty(block.description) ?? pickNonEmpty(block.content);

  const author = (() => {
    const u = block.user ?? {};
    const name = pickNonEmpty(u.full_name);
    const slug = pickNonEmpty(u.slug);
    const avatarUrl =
      pickNonEmpty(u.avatar_image?.thumb) ??
      pickNonEmpty(u.avatar_image?.display) ??
      pickNonEmpty(u.avatar);
    const out: NonNullable<Capture["author"]> = {};
    if (name) out.name = name;
    if (slug) {
      out.handle = slug;
      out.profileUrl = `https://www.are.na/${slug}`;
    }
    if (avatarUrl) out.avatarUrl = avatarUrl;
    return Object.keys(out).length > 0 ? out : undefined;
  })();

  const media = ((): Array<CaptureMedia> => {
    const picked = pickMediaUrlAndDims(block);
    if (!picked.url) return [];
    const entry: CaptureMedia = {
      url: picked.url,
      type: picked.type === "video" ? "video" : "image",
    };
    if (picked.width !== null) {
      entry.width = picked.width;
    }
    if (picked.height !== null) {
      entry.height = picked.height;
    }
    if (picked.poster && picked.type === "video") {
      entry.posterUrl = picked.poster;
    }
    return [entry];
  })();

  const metrics = ((): CaptureMetrics | undefined => {
    const out: CaptureMetrics = {};
    const connFromObj = block.connections?.count;
    const connFromCount = block.connections_count;
    if (connFromObj !== undefined) out.connections = connFromObj;
    else if (connFromCount !== undefined) out.connections = connFromCount;
    if (block.comment_count !== undefined) out.comments = block.comment_count;
    return Object.keys(out).length > 0 ? out : undefined;
  })();

  const upstream = ((): Capture["upstream"] => {
    const candidates = [
      pickNonEmpty(block.embed?.url),
      pickNonEmpty(block.attachment?.url),
      pickNonEmpty(block.source?.url),
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        return { url: candidate, host: new URL(candidate).host };
      } catch {
        /** A malformed candidate falls through to the next one. */
      }
    }
    return undefined;
  })();

  const channels = channelsFromBlock(block);
  const extras = ((): ArenaExtras | undefined => {
    const out: ArenaExtras = {};
    if (block.class !== undefined) out.blockClass = block.class;
    if (channels.length > 0) out.channels = channels;
    return Object.keys(out).length > 0 ? out : undefined;
  })();

  const url = block.source?.url || arenaUrl;

  const capture: Capture = {
    id,
    source: "arena",
    url,
    media,
  };
  if (title) capture.title = title;
  if (description) capture.description = clampDescription(description);
  if (author) capture.author = author;
  if (block.created_at) capture.publishedAt = block.created_at;
  if (metrics) capture.metrics = metrics;
  if (upstream) capture.upstream = upstream;
  if (extras) capture.extras = extras;

  return capture;
}

function pickNonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
