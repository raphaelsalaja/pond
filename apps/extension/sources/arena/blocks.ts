import { asNumber, asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

const BLOCK_ID_RE = /^\d+$/;

/** Only bodies that carry a block are worth parsing. */
const BLOCK_MARK = '"Block"';

/** The id of Are.na's v2 API object for a block: a numeric id, `base_class` Block, and its `class`. */
export function arenaBlockIdOf(
  node: JsonValue | undefined,
): string | undefined {
  if (!isRecord(node) || node.base_class !== "Block") return undefined;
  if (!asText(node.class)) return undefined;
  const id = asText(node.id) ?? asNumber(node.id)?.toString();
  return id && BLOCK_ID_RE.test(id) ? id : undefined;
}

/** Remembers every block in an API response the page received, such as a channel's contents or a block it connected. */
export function rememberArenaBlocks(
  body: string | null,
  blocks: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes(BLOCK_MARK)) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  walkRecords(json, (node: JsonRecord) => {
    const id = arenaBlockIdOf(node);
    if (id) blocks.remember(id, node, now);
  });
}
