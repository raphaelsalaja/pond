import type { JsonObject, JsonValue } from "@pond/schema/json";
import { majorityMediaType } from "@pond/schema/media-type";
import type { RawJson } from "@pond/schema/raw";
import { z } from "zod";
import type { EnqueueSeed } from "../pipeline/seed";
import { captureFromPin } from "../refresh/harvest/pinterest/api";

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return Object(value) === value && !Array.isArray(value);
}

const Text = z.string().min(1);
const Count = z.number();

function text(value: JsonValue | undefined): string | undefined {
  const parsed = Text.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** The pin's own id: Relay keeps it in `entityId` and a node id in `id`; the resource API keeps it in `id`. */
function pinIdOf(pin: JsonObject): string | undefined {
  return text(pin.entityId) ?? text(pin.id);
}

const USER_FIELDS: ReadonlyArray<[string, string]> = [
  ["full_name", "fullName"],
  ["username", "username"],
  ["profile_url", "profileUrl"],
  ["image_large_url", "imageLargeUrl"],
  ["image_medium_url", "imageMediumUrl"],
  ["image_small_url", "imageSmallUrl"],
];

function relayUser(user: JsonValue | undefined): JsonObject | undefined {
  if (!isJsonObject(user)) return undefined;
  const out: JsonObject = { ...user };
  for (const [from, to] of USER_FIELDS) {
    const value = user[from];
    if (out[to] === undefined && value !== undefined && value !== null) {
      out[to] = value;
    }
  }
  return out;
}

const PIN_FIELDS: ReadonlyArray<[string, string]> = [
  ["closeup_unified_title", "closeupUnifiedTitle"],
  ["grid_title", "closeupUnifiedTitle"],
  ["closeup_unified_description", "closeupUnifiedDescription"],
  ["seo_title", "seoTitle"],
  ["dominant_color", "dominantColor"],
  ["created_at", "createdAt"],
  ["repin_count", "repinCount"],
  ["total_reaction_count", "totalReactionCount"],
  ["share_count", "shareCount"],
  ["is_video", "isVideo"],
  ["mobile_link", "mobileLink"],
  ["story_pin_data", "storyPinData"],
];

const USER_KEYS: ReadonlyArray<[string, string]> = [
  ["native_creator", "nativeCreator"],
  ["closeup_unified_attribution", "closeupUnifiedAttribution"],
  ["origin_pinner", "originPinner"],
  ["closeup_attribution", "closeupAttribution"],
  ["pinner", "closeupAttribution"],
];

/**
 * The resource API, which feeds and boards read, names a pin's fields in
 * snake case where the pin page's Relay payload uses camel case. Renaming the
 * ones the pin reader uses lets one parser read both; Relay's own fields win.
 */
function relayPin(pin: JsonObject): JsonObject {
  const out: JsonObject = { ...pin };
  const fill = (key: string, value: JsonValue | undefined) => {
    if (out[key] === undefined && value !== undefined && value !== null) {
      out[key] = value;
    }
  };
  for (const [from, to] of PIN_FIELDS) fill(to, pin[from]);
  for (const [from, to] of USER_KEYS) fill(to, relayUser(pin[from]));
  for (const [, to] of USER_KEYS) {
    const user = relayUser(out[to]);
    if (user) out[to] = user;
  }
  if (isJsonObject(pin.images)) {
    for (const size of ["orig", "736x", "564x", "474x"]) {
      fill(`images_${size}`, pin.images[size]);
    }
  }
  const aggregated = pin.aggregated_pin_data;
  if (isJsonObject(aggregated)) {
    const stats = aggregated.aggregated_stats;
    const relayAggregated: JsonObject = {};
    if (isJsonObject(stats)) relayAggregated.aggregatedStats = stats;
    const comments = Count.safeParse(aggregated.comment_count);
    if (comments.success) relayAggregated.commentCount = comments.data;
    fill("aggregatedPinData", relayAggregated);
  }
  return out;
}

/**
 * Reads Pinterest's own object for a pin, from the pin page's Relay payload or
 * the resource API's feeds, with the parser pin harvest uses. A pin object for
 * another pin, or one without media, reads as nothing.
 */
export function pinterestSeedFromPin(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  if (!isJsonObject(post) || pinIdOf(post) !== sourceId) return null;
  const capture = captureFromPin(relayPin(post), sourceId);
  if (capture.media.length === 0) return null;
  const rawJson: RawJson = {
    capture,
    extractorId: "pinterest-seed",
    extractedAt: new Date().toISOString(),
  };
  const publishedAt = capture.publishedAt
    ? new Date(capture.publishedAt)
    : null;
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: capture.author?.name ?? capture.author?.handle ?? null,
    mediaUrl: capture.media[0]?.url ?? null,
    mediaType: majorityMediaType(
      capture.media.map((m) => (m.type === "video" ? "video" : "image")),
    ),
    publishedAt:
      publishedAt && Number.isFinite(publishedAt.getTime())
        ? publishedAt
        : null,
    lang: null,
  };
}
