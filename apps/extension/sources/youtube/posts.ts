import { asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

declare global {
  /** The player response a watch page is rendered from, set by YouTube's own inline script. */
  var ytInitialPlayerResponse: JsonValue | undefined;
}

const VIDEO_ID_RE = /^[\w-]{11}$/;

/** Only bodies that carry a player response are worth parsing. */
const PLAYER_MARK = '"videoDetails"';

/**
 * The parts of a player response a Seed reads: the video and its microformat.
 * Streaming addresses, ads, captions and storyboards stay behind, which keeps
 * the Seed small; the page's own objects are shared, not copied or changed.
 */
function playerOf(node: JsonRecord): { id: string; player: JsonRecord } | null {
  const details = node.videoDetails;
  if (!isRecord(details)) return null;
  const id = asText(details.videoId);
  if (!id || !VIDEO_ID_RE.test(id) || !asText(details.title)) return null;
  const player: JsonRecord = { videoDetails: details };
  if (isRecord(node.microformat)) player.microformat = node.microformat;
  return { id, player };
}

/** Remembers every player response in a `/youtubei/v1/` answer, such as a watch page reached in the app or a Short in the feed. */
export function rememberYoutubePlayers(
  body: string | null,
  posts: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes(PLAYER_MARK)) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  walkRecords(json, (node) => {
    const found = playerOf(node);
    if (found) posts.remember(found.id, found.player, now);
  });
}

/**
 * The Seed for a video whose watch page was opened directly, which YouTube
 * renders from `ytInitialPlayerResponse` rather than an API answer. That global
 * keeps the first video after in-app navigation, so another video's reads as
 * nothing. `observedAt` is when the page loaded.
 */
export function seedFromInitialPlayer(
  initial: JsonValue | undefined,
  id: string,
  observedAt: number,
): JsonValue | undefined {
  if (!isRecord(initial)) return undefined;
  const found = playerOf(initial);
  if (found?.id !== id) return undefined;
  return { source: "youtube", observedAt, post: found.player };
}
