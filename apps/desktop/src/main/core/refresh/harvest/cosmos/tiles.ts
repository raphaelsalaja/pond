import type { JsonValue } from "@pond/schema/json";
import type { Capture } from "@pond/schema/raw";
import { captureFromPageDom } from "../from-page";
import { browserValidators } from "../lib/browser-validation";
import { inPageCosmosNormalize } from "./normalize";

const normalize = inPageCosmosNormalize(browserValidators);

/** What a list query asks for on each element, and the fragments that needs. */
interface TileFields {
  fields: string;
  fragments: string;
}

const ID_TILE: TileFields = {
  fields: "id shareUrl createdAt",
  fragments: "",
};

/** The fields Cosmos's own web client reads for a tile, cut to what a Save keeps. */
const POST_TILE: TileFields = {
  fields: `__typename id shareUrl createdAt
      generatedCaption { text }
      product { name brand { name } }
      source { author { username fullName profileUrl avatarUrl } }
      ... on MediaElementTile { media { ...PondMedia } }
      ... on WebsiteElementTile {
        media { ...PondMedia }
        websiteTitle: title
        websiteDescription: description
      }`,
  fragments: `
fragment PondMedia on Media {
  __typename
  url
  ... on AnimatedImage { video { url } }
  ... on Video { thumbnail { url } }
}`,
};

export function libraryQuery(tile: TileFields): string {
  return `query PondLibrary($userId: UserId!, $pageSize: Int, $pageCursor: String) {
  allElementsV2(userId: $userId, meta: { pageSize: $pageSize, pageCursor: $pageCursor }) {
    items { ${tile.fields} }
    meta { nextPageCursor count }
  }
}${tile.fragments}`;
}

export function collectionQuery(tile: TileFields): string {
  return `query PondCollection($input: ClusterGetInput!, $pageSize: Int, $pageCursor: String) {
  clusterConnections(clusterInput: $input, meta: { pageSize: $pageSize, pageCursor: $pageCursor }) {
    items { element { ${tile.fields} } }
    meta { nextPageCursor count }
  }
}${tile.fragments}`;
}

/** No answer, a sign-in and a rate limit say nothing about the fields a query asked for. */
const UNRELATED_TO_FIELDS = new Set([0, 401, 403, 429]);

/**
 * Cosmos fails a whole page when it rejects one field, or cannot read one element's. Asking again for ids alone
 * keeps the import going, and those Saves read their own posts.
 */
export async function readTiles<Page>(
  read: (
    tile: TileFields,
  ) => Promise<{ ok: true; json: Page } | { ok: false; status: number }>,
): Promise<{ ok: true; json: Page } | { ok: false; status: number }> {
  const result = await read(POST_TILE);
  if (result.ok || UNRELATED_TO_FIELDS.has(result.status)) return result;
  return read(ID_TILE);
}

/** Reads an element tile into a Capture; one for another element, or without media, reads as nothing. */
export function captureFromTile(
  tile: JsonValue,
  sourceId: string,
): Capture | null {
  const element = normalize.elementFromTile(tile);
  if (element?.sourceId !== sourceId || !element.mediaUrls?.length) {
    return null;
  }
  const meta: Record<string, string> = {};
  if (element.authorName) meta.authorName = element.authorName;
  if (element.authorUrl) meta.authorUrl = element.authorUrl;
  if (element.authorAvatar) meta.authorAvatar = element.authorAvatar;
  const capture = captureFromPageDom(
    {
      title: element.title,
      description: element.description,
      author: element.author,
      mediaUrl: element.mediaUrl,
      mediaUrls: element.mediaUrls,
      mediaType: element.mediaType,
      meta,
    },
    {
      source: "cosmos",
      url: `https://www.cosmos.so/e/${sourceId}`,
      sourceId,
    },
  );
  return capture?.media.length ? capture : null;
}
