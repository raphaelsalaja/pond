/// <reference lib="dom" />

import type { JsonObject, JsonValue } from "@pond/schema/json";
import type { ListEntry } from "../list-types";

/** Facebook's GraphQL is private, so replies are read by field name wherever they sit rather than by a fixed path. */
type Value = JsonValue | undefined;

export interface PageInfo {
  endCursor: string | null;
  hasNext: boolean;
}

export interface SavedPage {
  entries: Array<ListEntry>;
  /** Counts saves that aren't Facebook posts too, such as links and Marketplace listings. */
  count: number;
  info: PageInfo | null;
}

export interface FacebookMedia {
  url: string;
  type: "image" | "video";
  poster?: string;
}

export interface FacebookPostPage {
  title?: string;
  description?: string;
  author?: string;
  mediaUrls: Array<FacebookMedia>;
  meta: {
    authorName?: string;
    authorAvatar?: string;
    authorUrl?: string;
    publishedAt?: string;
  };
}

interface PostRef {
  id: string;
  url: string;
}

/** Runs inside the page, so the list walk, its DOM fallback and the item harvest read posts the same way. */
export function inPageFacebookNormalize() {
  const ID = String.raw`(pfbid[A-Za-z0-9]+|\d{5,25})`;
  const POST_PATH = new RegExp(
    `^/(?:groups/[^/]+/(?:posts|permalink)|[^/]+/(?:posts|videos|photos))/(?:[^/]+/){0,2}?${ID}/?$`,
  );
  const REEL_PATH = /^\/reel\/(\d{5,25})\/?$/;
  const QUERY_PATH =
    /^\/(?:photo(?:\.php)?|permalink\.php|story\.php|watch(?:\/live)?|video\.php)\/?$/;
  const TITLE_CAP = 90;

  function isFields(value: Value): value is JsonObject {
    return Object(value) === value && !Array.isArray(value);
  }

  /** Only ever asked about what `JSON.parse` returned. */
  function isJson(value: unknown): value is JsonValue {
    return value !== undefined;
  }

  function isText(value: Value): value is string {
    return typeof value === "string";
  }

  function text(value: Value): string {
    return isText(value) ? value : "";
  }

  function link(value: Value): string {
    const url = text(value);
    return url.startsWith("https://") ? url : "";
  }

  function clean(value: Value): string {
    return text(value)
      .replaceAll("\u00A0", " ")
      .split("\n")
      .map((line) => line.replaceAll(/\s+/g, " ").trim())
      .join("\n")
      .replaceAll(/\n{3,}/g, "\n\n")
      .trim();
  }

  function titleFrom(value: string): string | undefined {
    const line = value.split("\n")[0]?.trim();
    if (!line) return undefined;
    if (line.length <= TITLE_CAP) return line;
    return `${line.slice(0, TITLE_CAP - 1).trimEnd()}…`;
  }

  /** Visits every object under `value` in document order; `visit` returns true to skip what's inside one. */
  function walk(value: Value, visit: (fields: JsonObject) => boolean): void {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, visit);
      return;
    }
    if (!isFields(value) || visit(value)) return;
    for (const item of Object.values(value)) walk(item, visit);
  }

  /** Drops tracking parameters and keeps the ones that name the post. */
  function postRef(raw: Value): PostRef | null {
    if (!text(raw)) return null;
    let url: URL;
    try {
      url = new URL(text(raw), "https://www.facebook.com");
    } catch {
      return null;
    }
    if (!/(?:^|\.)facebook\.com$/.test(url.hostname)) return null;
    const inPath =
      POST_PATH.exec(url.pathname)?.[1] ?? REEL_PATH.exec(url.pathname)?.[1];
    if (inPath) {
      return { id: inPath, url: `https://www.facebook.com${url.pathname}` };
    }
    if (!QUERY_PATH.test(url.pathname)) return null;
    for (const key of ["story_fbid", "fbid", "v"]) {
      const id = url.searchParams.get(key) ?? "";
      if (!new RegExp(`^${ID}$`).test(id)) continue;
      const kept = new URLSearchParams({ [key]: id });
      const owner = url.searchParams.get("id");
      if (key === "story_fbid" && owner) kept.set("id", owner);
      return {
        id,
        url: `https://www.facebook.com${url.pathname}?${kept.toString()}`,
      };
    }
    return null;
  }

  /** Story ids are base64 of `S:_I<author>:<post>:<post>`. */
  function numericId(value: Value): string | null {
    const id = text(value);
    if (/^\d{5,25}$/.test(id)) return id;
    try {
      return /^S:_I\d+:(?:VK:)?(\d{5,25})/.exec(atob(id))?.[1] ?? null;
    } catch {
      return null;
    }
  }

  /** Facebook changes a post's `pfbid` over time, so a numeric id replaces it wherever one is known. */
  function stable(ref: PostRef, holders: Array<JsonObject>): PostRef {
    if (!ref.id.startsWith("pfbid")) return ref;
    for (const holder of holders) {
      const id = numericId(holder.post_id) ?? numericId(holder.id);
      if (id) return { id, url: ref.url.replace(ref.id, id) };
    }
    return ref;
  }

  function labelled(value: Value): string {
    return clean(isFields(value) ? value.text : value);
  }

  function firstImage(value: Value): string {
    let found = "";
    walk(value, (fields) => {
      found ||= link(fields.uri);
      return found !== "";
    });
    return found;
  }

  function savableImage(savable: JsonObject): string {
    for (const [key, value] of Object.entries(savable)) {
      if (!/image|thumbnail|photo/i.test(key)) continue;
      const url = firstImage(value);
      if (url) return url;
    }
    return "";
  }

  function savableAuthor(savable: JsonObject): string {
    const actors = savable.savable_actors;
    const actor = Array.isArray(actors) ? actors[0] : savable.owner;
    return isFields(actor) ? clean(actor.name) : "";
  }

  /** A saved link arrives with the post that shared it as its container, and that post is what gets saved. */
  function entryFromSave(node: JsonObject): ListEntry | null {
    const holders = [node.savable, node.container_savable].filter((value) =>
      isFields(value),
    );
    for (const holder of holders) {
      const ref =
        postRef(holder.savable_permalink) ??
        postRef(holder.permalink_url) ??
        postRef(holder.url);
      if (!ref) continue;
      const { id, url } = stable(ref, [holder]);
      const entry: ListEntry = { sourceId: id, url, listKinds: ["saved"] };
      for (const from of [holder, ...holders]) {
        const description = labelled(from.savable_description);
        const title = titleFrom(labelled(from.savable_title) || description);
        const author = savableAuthor(from);
        const image = savableImage(from);
        if (title) entry.title ??= title;
        if (description) entry.description ??= description;
        if (author) entry.author ??= author;
        if (image) entry.mediaUrl ??= image;
      }
      if (entry.mediaUrl) {
        entry.mediaUrls = [{ url: entry.mediaUrl, type: "image" }];
        entry.mediaType = "image";
      }
      return entry;
    }
    return null;
  }

  function savedPage(documents: Array<JsonValue>): SavedPage {
    const page: SavedPage = { entries: [], count: 0, info: null };
    const seen = new Set<string>();
    walk(documents, (fields) => {
      if (isFields(fields.savable)) {
        page.count += 1;
        const entry = entryFromSave(fields);
        if (entry && !seen.has(entry.sourceId)) {
          seen.add(entry.sourceId);
          page.entries.push(entry);
        }
        return true;
      }
      const info = fields.page_info;
      if (isFields(info)) {
        page.info = {
          endCursor: text(info.end_cursor) || null,
          hasNext: info.has_next_page === true,
        };
      }
      return false;
    });
    return page;
  }

  /** A reply streams one JSON document per line, behind a guard against being run as a script. */
  function parseReply(body: string): Array<JsonValue> {
    return body.split("\n").flatMap((line) => {
      const json = line.replace(/^\s*for\s*\(;;\);/, "").trim();
      if (!json) return [];
      try {
        const parsed: unknown = JSON.parse(json);
        return isJson(parsed) ? [parsed] : [];
      } catch {
        return [];
      }
    });
  }

  /** The page's first replies arrive inlined in its HTML. */
  function embedded(root: ParentNode): Array<JsonValue> {
    return Array.from(
      root.querySelectorAll('script[type="application/json"]'),
    ).flatMap((script) => parseReply(script.textContent ?? ""));
  }

  /** Climbs to the largest box that holds only this post, which is its card. */
  function cardOf(anchor: Element, id: string): Element {
    let card = anchor;
    for (let step = 0; step < 14; step++) {
      const parent = card.parentElement;
      if (!parent || parent.matches("[role='main'], body")) break;
      const alone = Array.from(parent.querySelectorAll("a[href]")).every(
        (a) => (postRef(a.getAttribute("href"))?.id ?? id) === id,
      );
      if (!alone) break;
      card = parent;
    }
    return card;
  }

  function renderedEntries(root: ParentNode): Array<ListEntry> {
    const entries = new Map<string, ListEntry>();
    const main = root.querySelector("[role='main']") ?? root;
    for (const a of Array.from(main.querySelectorAll("a[href]"))) {
      const ref = postRef(a.getAttribute("href"));
      if (!ref) continue;
      const entry: ListEntry = entries.get(ref.id) ?? {
        sourceId: ref.id,
        url: ref.url,
        listKinds: ["saved"],
      };
      const title = titleFrom(clean(a.textContent));
      if (title) entry.title ??= title;
      if (!entry.mediaUrl) {
        const image = Array.from(
          cardOf(a, ref.id).querySelectorAll("img"),
        ).find((img) => /^https:\/\/scontent/.test(img.src));
        if (image) {
          entry.mediaUrl = image.src;
          entry.mediaUrls = [{ url: image.src, type: "image" }];
          entry.mediaType = "image";
        }
      }
      entries.set(ref.id, entry);
    }
    return [...entries.values()];
  }

  /** Comments, suggestions and a reshared post carry authors, text and media that aren't this post's own. */
  const FOREIGN =
    /comment|feedback|attached_story|related|suggest|nextMedia|prevMedia/i;

  function own(value: Value, visit: (fields: JsonObject) => boolean): void {
    if (Array.isArray(value)) {
      for (const item of value) own(item, visit);
      return;
    }
    if (!isFields(value) || visit(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (!FOREIGN.test(key)) own(item, visit);
    }
  }

  function videoUrl(video: JsonObject): string {
    const files = new Map<string, string>();
    own(video, (fields) => {
      for (const key of [
        "browser_native_hd_url",
        "playable_url_quality_hd",
        "browser_native_sd_url",
        "playable_url",
      ]) {
        const url = link(fields[key]);
        if (url && !files.has(key)) files.set(key, url);
      }
      const progressive = link(fields.progressive_url);
      if (progressive) {
        const quality = isFields(fields.metadata)
          ? text(fields.metadata.quality)
          : "";
        files.set(
          /hd/i.test(quality) ? "browser_native_hd_url" : "playable_url",
          progressive,
        );
      }
      return false;
    });
    return (
      files.get("browser_native_hd_url") ??
      files.get("playable_url_quality_hd") ??
      files.get("browser_native_sd_url") ??
      files.get("playable_url") ??
      ""
    );
  }

  function mediaFrom(fields: JsonObject): FacebookMedia | null {
    if (fields.__typename === "Photo") {
      const url =
        firstImage(fields.viewer_image) ||
        firstImage(fields.photo_image) ||
        firstImage(fields.image);
      return url ? { url, type: "image" } : null;
    }
    if (fields.__typename !== "Video") return null;
    const poster =
      firstImage(fields.preferred_thumbnail) ||
      firstImage(fields.thumbnailImage) ||
      firstImage(fields.image);
    const url = videoUrl(fields);
    if (url) {
      return poster ? { url, type: "video", poster } : { url, type: "video" };
    }
    return poster ? { url: poster, type: "image" } : null;
  }

  /** Finds the post by id, because its page also holds suggested posts and, for a reel, the ones that play next. */
  function postPage(
    documents: Array<JsonValue>,
    id: string,
  ): FacebookPostPage | null {
    const opaque = !/^\d+$/.test(id);
    const scopes: Array<JsonObject> = [];
    walk(documents, (fields) => {
      const story = isFields(fields.comet_sections) && Boolean(fields.post_id);
      const media =
        fields.__typename === "Photo" || fields.__typename === "Video";
      if (story && (opaque ? scopes.length === 0 : fields.post_id === id)) {
        scopes.unshift(fields);
      } else if (media && fields.id === id) {
        scopes.push(fields);
      }
      return false;
    });
    if (scopes.length === 0) return null;

    const page: FacebookPostPage = { mediaUrls: [], meta: {} };
    const media = new Map<string, FacebookMedia>();
    let created = 0;
    own(scopes, (fields) => {
      if (!page.description && isFields(fields.message)) {
        const message = clean(fields.message.text);
        if (message) page.description = message;
      }
      const actors = Array.isArray(fields.actors)
        ? fields.actors[0]
        : (fields.owner ?? fields.video_owner);
      if (isFields(actors)) {
        const name = clean(actors.name);
        const profile = link(actors.url) || link(actors.profile_url);
        const avatar = firstImage(actors.profile_picture);
        if (name) page.meta.authorName ??= name;
        /** The avatar and link can come from a second mention of the same author. */
        if (name === page.meta.authorName) {
          if (profile) page.meta.authorUrl ??= profile;
          if (avatar) page.meta.authorAvatar ??= avatar;
        }
      }
      created ||= Number(
        fields.creation_time ?? fields.created_time ?? fields.publish_time ?? 0,
      );
      const found = mediaFrom(fields);
      if (found) {
        const key = text(fields.id) || found.url;
        const kept = media.get(key);
        if (!kept || (kept.type === "image" && found.type === "video")) {
          media.set(key, found);
        }
      }
      return false;
    });
    page.mediaUrls = [...media.values()];
    if (created > 0) {
      page.meta.publishedAt = new Date(created * 1000).toISOString();
    }
    if (page.meta.authorName) page.author = page.meta.authorName;
    const title = titleFrom(page.description ?? "");
    if (title) page.title = title;
    return page.description || page.mediaUrls.length > 0 ? page : null;
  }

  return {
    clean,
    isJson,
    titleFrom,
    isFields,
    text,
    postRef,
    savedPage,
    parseReply,
    embedded,
    renderedEntries,
    postPage,
  };
}
