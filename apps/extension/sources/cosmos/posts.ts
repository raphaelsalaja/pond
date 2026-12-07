import { asNumber, asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

/** Only bodies that carry an element tile are worth parsing. */
const TILE_MARK = "ElementTile";

/**
 * Cosmos's GraphQL object for an element (`MediaElementTile`,
 * `WebsiteElementTile`): a numeric id and its media. A tile a query trimmed to
 * its id is skipped, so it never replaces a whole one already kept.
 */
function tileIdOf(node: JsonRecord): string | undefined {
  if (!/ElementTile$/.test(asText(node.__typename) ?? "")) return undefined;
  if (!isRecord(node.media)) return undefined;
  const id = asText(node.id) ?? asNumber(node.id)?.toString();
  return id && /^[1-9]\d*$/.test(id) ? id : undefined;
}

/** Remembers every element in a GraphQL response the page received, such as a feed, a collection or an element's own page. */
export function rememberCosmosElements(
  body: string | null,
  posts: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes(TILE_MARK)) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  walkRecords(json, (node) => {
    const id = tileIdOf(node);
    if (id) posts.remember(id, node, now);
  });
}

/**
 * The Seed for an element that reached the page server-rendered rather than
 * through the API, such as an element page opened directly. `payloads` are the
 * Apollo data the page was rendered with, as JSON, and `observedAt` is when it loaded.
 */
export function seedFromApolloData(
  payloads: Iterable<string | null>,
  id: string,
  observedAt: number,
): JsonValue | undefined {
  for (const text of payloads) {
    if (!text?.includes(TILE_MARK) || !text.includes(id)) continue;
    const json = parseJsonValue(text);
    if (json === null) continue;
    let found: JsonRecord | undefined;
    walkRecords(json, (node) => {
      if (!found && tileIdOf(node) === id) found = node;
    });
    if (found) return { source: "cosmos", observedAt, post: found };
  }
  return undefined;
}
