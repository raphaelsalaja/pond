import type { JsonValue } from "@pond/schema/json";
import type { RawJson } from "@pond/schema/raw";
import type { EnqueueSeed } from "../pipeline/seed";
import { saveAuthorFrom } from "../pipeline/ytdlp-author";
import { captureFromPageDom } from "../refresh/harvest/from-page";
import { browserValidators } from "../refresh/harvest/lib/browser-validation";
import { urlForHarvest } from "../refresh/harvest/youtube/item";
import { inPageYoutubeNormalize } from "../refresh/harvest/youtube/normalize";
import type { YoutubePlayerResponse } from "../refresh/harvest/youtube/normalize";

const normalize = inPageYoutubeNormalize(browserValidators);

/** The watch page harvest reads a Short of this length or less from the Shorts page, for its upright cover. */
const SHORTS_MAX_SEC = 180;

/**
 * Reads YouTube's own object for a video, the player response a watch page is
 * rendered from, with the parser watch page harvest uses. A response for
 * another video, or one without the title, channel, length and poster a
 * YouTube Save needs, reads as nothing, and so
 * does a possible Short without its upright cover, which harvest goes and finds.
 */
export function youtubeSeedFromPlayer(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const object = browserValidators.object.safeParse(post);
  if (!object.success) return null;
  const player: YoutubePlayerResponse = object.data;
  const id = browserValidators.text.safeParse(player.videoDetails?.videoId);
  if (!id.success || id.data !== sourceId) return null;
  const page = normalize.watchPageFromPlayer(player);
  const duration = page?.meta?.durationSec;
  if (!page?.mediaUrl || !page.author || duration === undefined) return null;
  if (!normalize.hasPortraitThumbnail(player) && duration <= SHORTS_MAX_SEC) {
    return null;
  }
  const url = urlForHarvest(`https://www.youtube.com/watch?v=${sourceId}`);
  const capture = captureFromPageDom(page, {
    source: "youtube",
    url,
    sourceId,
  });
  if (!capture) return null;
  const rawJson: RawJson = {
    capture,
    extractorId: "youtube-seed",
    extractedAt: new Date().toISOString(),
  };
  const publishedAt = capture.publishedAt
    ? new Date(capture.publishedAt)
    : null;
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: saveAuthorFrom(capture),
    mediaUrl: capture.media[0]?.url ?? null,
    mediaType: "video",
    publishedAt:
      publishedAt && Number.isFinite(publishedAt.getTime())
        ? publishedAt
        : null,
    lang: null,
  };
}
