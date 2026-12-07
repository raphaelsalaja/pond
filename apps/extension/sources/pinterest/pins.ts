import { asText, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

const PIN_ID_RE = /^\d+$/;

/** Only bodies that carry a pin's media are worth parsing. */
const MEDIA_MARK = "pinimg.com";

const MEDIA_KEYS = [
  "images",
  "images_orig",
  "images_736x",
  "imageLargeUrl",
  "videos",
  "carousel_data",
  "carouselData",
  "story_pin_data",
  "storyPinData",
];

const RELAY_CALL_RE =
  /__PWS_RELAY_REGISTER_COMPLETED_REQUEST__\(\s*"(?:[^"\\]|\\.)*"\s*,\s*([\s\S]*?)\)\s*;?\s*$/;

/**
 * Pinterest's object for a pin, with its media: the resource API's feeds mark
 * it `type: "pin"` with the id in `id`, and Relay keeps the id in `entityId`.
 */
function pinIdOf(node: JsonRecord): string | undefined {
  const id =
    asText(node.entityId) ??
    (node.type === "pin" ? asText(node.id) : undefined);
  if (!id || !PIN_ID_RE.test(id)) return undefined;
  const hasMedia = MEDIA_KEYS.some(
    (key) => node[key] !== undefined && node[key] !== null,
  );
  return hasMedia ? id : undefined;
}

/** Each pin's first object in a response is its fullest; later copies are nested summaries. */
function eachPin(
  json: JsonValue,
  visit: (id: string, node: JsonRecord) => void,
): void {
  const seen = new Set<string>();
  walkRecords(json, (node) => {
    const id = pinIdOf(node);
    if (!id || seen.has(id)) return;
    seen.add(id);
    visit(id, node);
  });
}

/** Remembers every pin in an API response the page received, such as a feed page or a pin's details. */
export function rememberPinterestPins(
  body: string | null,
  posts: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes(MEDIA_MARK)) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  eachPin(json, (id, node) => posts.remember(id, node, now));
}

/** A page script is either JSON, such as `__PWS_INITIAL_PROPS__`, or a Relay call that registers a server-rendered query result. */
function parsePayload(text: string): JsonValue | null {
  const json = parseJsonValue(text.trim());
  if (json !== null) return json;
  const call = text.match(RELAY_CALL_RE)?.[1];
  return call ? parseJsonValue(call) : null;
}

/**
 * The Seed for a pin that reached the page server-rendered rather than through
 * the API, such as a pin page opened directly. `payloads` are the texts of the
 * page's inline scripts, and `observedAt` is when the page loaded.
 */
export function seedFromPagePayloads(
  payloads: Iterable<string>,
  pinId: string,
  observedAt: number,
): JsonValue | undefined {
  for (const text of payloads) {
    if (!text.includes(MEDIA_MARK) || !text.includes(pinId)) continue;
    const json = parsePayload(text);
    if (json === null) continue;
    let found: JsonRecord | undefined;
    eachPin(json, (id, node) => {
      if (!found && id === pinId) found = node;
    });
    if (found) return { source: "pinterest", observedAt, post: found };
  }
  return undefined;
}
