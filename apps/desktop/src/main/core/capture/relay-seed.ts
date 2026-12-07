import type { CaptureSeed } from "@pond/schema/capture";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import { sourceIdFromUrl } from "@pond/schema/sources";
import { normalizeUrl } from "../pipeline/enqueue-input";
import { classifyUrlToSource } from "../pipeline/extractors";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import type { EnqueueSeed } from "../pipeline/seed";
import { richThreadFromNode } from "../refresh/harvest/threads/graphql";
import type { RichThread } from "../refresh/harvest/threads/graphql";
import { resolveTweet } from "../refresh/harvest/twitter/graphql";
import type { RichTweet } from "../refresh/harvest/twitter/graphql";
import { buildThreadsSavedSeed } from "../sync/threads-seed";
import { buildTwitterBookmarkSeed } from "../sync/twitter-seed";
import { arenaSeedFromBlock } from "./arena-seed";
import { cosmosSeedFromTile } from "./cosmos-seed";
import { githubSeedFromPage } from "./github-seed";
import { instagramSeedFromNode } from "./instagram-seed";
import { pinterestSeedFromPin } from "./pinterest-seed";
import { redditSeedFromPost } from "./reddit-seed";
import { substackSeedFromPost } from "./substack-seed";
import { tiktokSeedFromItem } from "./tiktok-seed";
import { youtubeSeedFromPlayer } from "./youtube-seed";

function isJsonObject(value: JsonValue): value is JsonObject {
  return Object(value) === value && !Array.isArray(value);
}

/** A node the site trimmed (a tombstone, a stub without its author) reads as an empty post; harvesting is better than seeding that. */
function hasContent(rich: RichTweet | RichThread): boolean {
  if (!rich.author.handle) return false;
  return rich.fullText.trim() !== "" || rich.media.length > 0 || !!rich.card;
}

function seedForPost(seed: CaptureSeed, sourceId: string): EnqueueSeed | null {
  if (seed.source === "twitter") {
    const rich = resolveTweet(seed.post);
    if (rich?.tweetId !== sourceId || !hasContent(rich)) return null;
    return buildTwitterBookmarkSeed({
      tweetId: rich.tweetId,
      url: rich.url,
      rich,
    });
  }
  if (seed.source === "arena") return arenaSeedFromBlock(seed.post, sourceId);
  if (seed.source === "instagram") {
    return instagramSeedFromNode(seed.post, sourceId);
  }
  if (seed.source === "tiktok") {
    return tiktokSeedFromItem(seed.post, sourceId);
  }
  if (seed.source === "cosmos") {
    return cosmosSeedFromTile(seed.post, sourceId);
  }
  if (seed.source === "pinterest") {
    return pinterestSeedFromPin(seed.post, sourceId);
  }
  if (seed.source === "reddit") {
    return redditSeedFromPost(seed.post, sourceId);
  }
  if (seed.source === "youtube") {
    return youtubeSeedFromPlayer(seed.post, sourceId);
  }
  if (seed.source === "github") {
    return githubSeedFromPage(seed.post, sourceId);
  }
  if (seed.source === "substack") {
    return substackSeedFromPost(seed.post, sourceId);
  }
  if (!isJsonObject(seed.post)) return null;
  const rich = richThreadFromNode(seed.post);
  if (rich?.postId !== sourceId || !hasContent(rich)) return null;
  return buildThreadsSavedSeed({ postId: rich.postId, url: rich.url, rich });
}

/**
 * Turns the post a relay saw on the page into a Seed for the Save at `url`.
 * The page is untrusted, so a Seed for another post, another Source, or one
 * past the harvest freshness window is dropped and the Save harvests as usual.
 */
export function seedFromRelay(
  url: string,
  seed: CaptureSeed,
  now = Date.now(),
): EnqueueSeed | null {
  const normalized = normalizeUrl(url);
  const { source } = classifyUrlToSource(normalized);
  if (source !== seed.source) return null;
  const sourceId = sourceIdFromUrl(source, normalized);
  if (!sourceId) return null;
  const built = seedForPost(seed, sourceId);
  if (!built) return null;
  const rawJson = {
    ...built.rawJson,
    extractorId: `${seed.source}-relay-seed`,
    extractedAt: new Date(Math.min(seed.observedAt, now)).toISOString(),
  };
  if (!isFreshHarvest(rawJson, now)) return null;
  return { ...built, rawJson };
}
