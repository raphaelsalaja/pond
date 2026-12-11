import type { Source } from "@pond/schema/db";
import {
  EXTERNAL_SOURCE_IDS,
  profileHandleFromUrl,
  sourceLabel,
} from "@pond/schema/sources";
import { load } from "cheerio";
import type { CheerioAPI } from "cheerio";
import { z } from "zod";

export interface ProfilePageMatch {
  source: Exclude<Source, "local" | "web">;
  handle: string;
}

export interface ParsedProfile {
  source: Source;
  platform: string;
  handle?: string;
  name?: string;
  description?: string;
  avatarUrl?: string;
  followers?: number;
  following?: number;
  posts?: number;
  verified?: boolean;
}

const OG_IMAGE_AVATAR_SOURCES = new Set([
  "arena",
  "cosmos",
  "github",
  "instagram",
  "threads",
  "twitter",
  "youtube",
]);

const JsonLdImageSchema = z.union([
  z.string(),
  z
    .object({ url: z.string().optional(), contentUrl: z.string().optional() })
    .transform((image) => image.url ?? image.contentUrl),
]);
const JsonLdInteractionKindSchema = z.union([
  z.string(),
  z
    .object({ "@type": z.string().optional() })
    .transform((type) => type["@type"]),
]);
const JsonLdInteractionSchema = z.object({
  interactionType: JsonLdInteractionKindSchema.optional(),
  userInteractionCount: z.union([z.number().finite(), z.string()]).optional(),
});
const JsonLdEntitySchema = z.object({
  "@type": z.union([z.string(), z.array(z.string())]).optional(),
  name: z.string().optional(),
  alternateName: z.string().optional(),
  description: z.string().optional(),
  image: JsonLdImageSchema.optional(),
  interactionStatistic: z
    .union([JsonLdInteractionSchema, z.array(JsonLdInteractionSchema)])
    .optional(),
});
const JsonLdNodeSchema = JsonLdEntitySchema.extend({
  "@graph": z.array(z.json()).optional(),
  mainEntity: z.json().optional(),
});
type JsonLdEntity = z.infer<typeof JsonLdEntitySchema>;
type JsonLdNode = z.infer<typeof JsonLdNodeSchema>;

/** Profile URLs are exact source shapes, independent of whether a page exposes profile metadata. */
export function profileMatchForUrl(rawUrl: string): ProfilePageMatch | null {
  for (const source of EXTERNAL_SOURCE_IDS) {
    const handle = profileHandleFromUrl(source, rawUrl);
    if (handle) return { source, handle };
  }
  return null;
}

function compactCount(raw: string | undefined): number | undefined {
  const match = raw?.trim().match(/^([\d,.]+)\s*([kmb])?$/i);
  if (!match) return undefined;
  const base = Number.parseFloat((match[1] ?? "").replaceAll(",", ""));
  if (!Number.isFinite(base)) return undefined;
  const suffix = (match[2] ?? "").toLowerCase();
  const scale =
    suffix === "k"
      ? 1000
      : suffix === "m"
        ? 1_000_000
        : suffix === "b"
          ? 1_000_000_000
          : 1;
  return Math.round(base * scale);
}

function interactionCount(
  value: number | string | undefined,
): number | undefined {
  const numeric = z.number().finite().safeParse(value);
  if (numeric.success) return numeric.data;
  const text = z.string().safeParse(value);
  return text.success ? compactCount(text.data) : undefined;
}

function arrayOf<T>(value: T | Array<T> | undefined): Array<T> {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function typeList(value: string | Array<string> | undefined): Array<string> {
  return arrayOf(value).map((item) => item.toLowerCase());
}

function imageUrl(src: string | undefined, pageUrl: URL): string | undefined {
  if (!src) return undefined;
  try {
    const url = new URL(src, pageUrl);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function followCounts(
  value: JsonLdEntity["interactionStatistic"],
): Array<number> {
  return arrayOf(value)
    .filter((item) => item.interactionType?.toLowerCase().includes("follow"))
    .map((item) => interactionCount(item.userInteractionCount))
    .filter((count): count is number => count !== undefined);
}

export function parseJson(text: string) {
  try {
    const parsed = z.json().safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function jsonLdNodes(text: string): Array<JsonLdNode> {
  const data = parseJson(text);
  if (data === undefined) return [];
  const roots = Array.isArray(data) ? data : [data];
  const nodes: Array<JsonLdNode> = [];
  for (const root of roots) {
    const node = JsonLdNodeSchema.safeParse(root);
    if (!node.success) continue;
    nodes.push(node.data);
    for (const child of node.data["@graph"] ?? []) {
      const childNode = JsonLdNodeSchema.safeParse(child);
      if (childNode.success) nodes.push(childNode.data);
    }
  }
  return nodes;
}

interface JsonLdIdentity {
  name?: string;
  handle?: string;
  description?: string;
  avatarUrl?: string;
  followers?: number;
  following?: number;
}

function jsonLdIdentity(html: string, pageUrl: URL): JsonLdIdentity | null {
  const $ = load(html);
  for (const element of $('script[type="application/ld+json"]').toArray()) {
    for (const node of jsonLdNodes($(element).contents().text())) {
      const types = typeList(node["@type"]);
      if (!types.includes("profilepage")) continue;
      const entityParsed = JsonLdEntitySchema.safeParse(node.mainEntity);
      const entity = entityParsed.success ? entityParsed.data : node;
      const entityTypes = typeList(entity["@type"]);
      if (
        entity !== node &&
        !entityTypes.includes("person") &&
        !entityTypes.includes("organization")
      ) {
        continue;
      }
      const follows = followCounts(entity.interactionStatistic).concat(
        entity === node ? [] : followCounts(node.interactionStatistic),
      );
      return {
        name: entity.name?.trim(),
        handle: entity.alternateName?.replace(/^@/, "").trim(),
        description: entity.description?.trim(),
        avatarUrl: imageUrl(entity.image, pageUrl),
        followers: follows[0],
      };
    }
  }
  return null;
}

function metaText($: CheerioAPI, key: string): string | undefined {
  const value =
    $(`meta[property="${key}"]`).attr("content") ??
    $(`meta[name="${key}"]`).attr("content");
  const trimmed = value?.replaceAll(/\s+/g, " ").trim();
  return trimmed || undefined;
}

interface TitleIdentity {
  name?: string;
  handle?: string;
}

function titleIdentity(
  title: string | undefined,
  fallbackHandle: string | undefined,
): TitleIdentity {
  if (!title) return { handle: fallbackHandle };
  const cleanTitle = title.replaceAll(/\s+/g, " ").trim();
  const escapedHandle = fallbackHandle?.replaceAll(
    /[.*+?^${}()|[\]\\]/g,
    String.raw`\$&`,
  );
  const handleMatch = escapedHandle
    ? cleanTitle.match(new RegExp(`\\((@?${escapedHandle})\\)`, "i"))
    : cleanTitle.match(/\(@?([A-Za-z0-9][A-Za-z0-9._-]*)\)/);
  const handle = handleMatch?.[1]?.replace(/^@/, "") ?? fallbackHandle;
  let name = cleanTitle;
  if (handleMatch?.[0]) name = name.replace(handleMatch[0], "");
  name = name
    .replace(/\s+on\s+(?:X|Twitter|Threads|Tumblr)$/i, "")
    .replace(/\s+\/\s+X$/i, "")
    .replace(/\s+[—-]\s+Bluesky$/i, "")
    .replace(/\s+-\s+Overview$/i, "")
    .replace(/\s*[|•]\s*.*$/u, "")
    .trim();
  if (!name || name.toLowerCase() === `@${handle?.toLowerCase()}`) {
    return { handle };
  }
  return { name, handle };
}

interface AudienceStats {
  followers?: number;
  following?: number;
  posts?: number;
}

function descriptionStats(description: string | undefined): AudienceStats {
  if (!description) return {};
  const count = String.raw`([\d,.]+[KMBkmb]?)`;
  const instagram = description.match(
    new RegExp(
      `${count}\\s+Followers?,\\s*${count}\\s+Following,\\s*${count}\\s+Posts?`,
      "i",
    ),
  );
  if (instagram) {
    return {
      followers: compactCount(instagram[1]),
      following: compactCount(instagram[2]),
      posts: compactCount(instagram[3]),
    };
  }
  const threads = description.match(
    new RegExp(`${count}\\s+Followers?\\s*•\\s*${count}\\s+Threads?`, "i"),
  );
  if (threads) {
    return {
      followers: compactCount(threads[1]),
      posts: compactCount(threads[2]),
    };
  }
  return {};
}

function profileDescription(
  description: string | undefined,
): string | undefined {
  if (!description) return undefined;
  if (/^[\d,.]+[KMBkmb]?\s+Followers?,/i.test(description)) return undefined;
  return (
    description
      .replace(
        /^[\d,.]+[KMBkmb]?\s+Followers?\s*•\s*[\d,.]+[KMBkmb]?\s+Threads?\s*•\s*/i,
        "",
      )
      .replace(/\s*See the latest conversations.*$/i, "")
      .trim() || undefined
  );
}

/** Parses public profile identity from the HTML already fetched for a save. */
export function parseProfileHtml(input: {
  url: string;
  html: string;
  source?: Source;
  fallbackHandle?: string;
  platform?: string;
}): ParsedProfile | null {
  let pageUrl: URL;
  try {
    pageUrl = new URL(input.url);
  } catch {
    return null;
  }
  const match = profileMatchForUrl(input.url);
  const source = input.source ?? match?.source ?? "web";
  const fallbackHandle = input.fallbackHandle ?? match?.handle;
  const $ = load(input.html);
  const ld = jsonLdIdentity(input.html, pageUrl);
  const ogType = metaText($, "og:type")?.toLowerCase();
  const typedProfile = ogType === "profile";
  if (!match && !ld && !typedProfile) return null;

  const title = titleIdentity(
    ld?.name ?? metaText($, "og:title") ?? $("title").first().text(),
    ld?.handle ?? metaText($, "profile:username") ?? fallbackHandle,
  );
  const description = profileDescription(
    ld?.description ??
      metaText($, "og:description") ??
      metaText($, "description"),
  );
  const stats = descriptionStats(
    metaText($, "og:description") ?? metaText($, "description"),
  );
  const platform =
    input.platform ??
    (source === "web"
      ? (metaText($, "og:site_name") ?? pageUrl.hostname.replace(/^www\./, ""))
      : sourceLabel(source));
  const ogImage = imageUrl(metaText($, "og:image"), pageUrl);
  const tumblrAvatar =
    source === "tumblr" && title.handle
      ? `https://api.tumblr.com/v2/blog/${encodeURIComponent(title.handle)}/avatar/512`
      : undefined;
  const avatarUrl =
    ld?.avatarUrl ??
    tumblrAvatar ??
    (OG_IMAGE_AVATAR_SOURCES.has(source) || (!match && typedProfile)
      ? ogImage
      : undefined);

  /** A login wall titles the page with the bare platform name, which is never the profile's name unless the handle is too. */
  const name =
    title.name?.toLowerCase() === platform.toLowerCase() &&
    title.handle?.toLowerCase() !== platform.toLowerCase()
      ? undefined
      : title.name;

  return {
    source,
    platform,
    handle: title.handle,
    name,
    description,
    avatarUrl,
    followers: ld?.followers ?? stats.followers,
    following: ld?.following ?? stats.following,
    posts: stats.posts,
  };
}
