import { setTimeout as sleep } from "node:timers/promises";
import { session } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import { governed } from "../../../pipeline/request-pace";
import type { RequestPace } from "../../../pipeline/request-pace";
import { partitionForIngest } from "../../../sync/accounts";
import type { ListHarvestArgs, ListHarvestResult } from "../list-types";
import { cosmosAccessToken, refreshResultFromResponse } from "./access-token";
import type {
  CosmosRefreshResult,
  CosmosRefreshTrigger,
  CosmosTokenSource,
} from "./access-token";
import {
  CosmosClusterConnectionsDataSchema,
  CosmosClustersDataSchema,
  CosmosLibraryDataSchema,
  CosmosMeDataSchema,
  pageFromClusterConnections,
  pageFromClusters,
  pageFromLibrary,
  viewerFromMeData,
} from "./listing";
import type { CosmosCollection, CosmosViewer, LibraryPage } from "./listing";

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const GRAPHQL_URL = "https://api.cosmos.so/graphql";
const REFRESH_URL = "https://www.cosmos.so/api/refresh-token";
/** Cosmos GraphQL validates this client name and requires a Bearer access token. */
const COSMOS_CLIENT_NAME = "cosmos-web";
const PAGE_SIZE = 50;
const MAX_PAGES = 200;

const VIEWER_QUERY = `query PondViewer { me { id username avatarUrl } }`;
const LIBRARY_QUERY = `query PondLibrary($userId: UserId!, $pageSize: Int, $pageCursor: String) {
  allElementsV2(userId: $userId, meta: { pageSize: $pageSize, pageCursor: $pageCursor }) {
    items { id shareUrl createdAt }
    meta { nextPageCursor count }
  }
}`;
const COLLECTION_QUERY = `query PondCollection($input: ClusterGetInput!, $pageSize: Int, $pageCursor: String) {
  clusterConnections(clusterInput: $input, meta: { pageSize: $pageSize, pageCursor: $pageCursor }) {
    items { element { id shareUrl createdAt } }
    meta { nextPageCursor count }
  }
}`;
const CLUSTERS_QUERY = `query PondClusters($userId: UserId!, $pageSize: Int, $pageCursor: String) {
  userClusters(userId: $userId, meta: { pageSize: $pageSize, pageCursor: $pageCursor }) {
    items { id name slug owner { username } numberOfElements }
    meta { nextPageCursor }
  }
}`;

const GraphqlErrorSchema = z
  .object({
    message: z.string().optional().catch(undefined),
    extensions: z
      .object({ code: z.string().optional().catch(undefined) })
      .optional()
      .catch(undefined),
  })
  .catch({});

const GraphqlEnvelopeSchema = z
  .object({
    data: z.record(z.string(), z.unknown()).nullish().catch(undefined),
    errors: z.array(GraphqlErrorSchema).optional().catch(undefined),
  })
  .catch({});

/** The owner is part of a collection's address, so walking one needs no viewer lookup. */
type OwnedCollection = CosmosCollection & { ownerUsername: string };

type JsonResult<T> = { ok: true; json: T } | { ok: false; status: number };

export async function probeCosmosHandle(
  partition: string,
  pace: RequestPace,
): Promise<string | null> {
  const viewer = await fetchCosmosViewer(partition, pace);
  if (!viewer) return null;
  log.info("[pond cosmos-api] probed handle", viewer.handle);
  return viewer.handle;
}

export async function fetchCosmosViewer(
  partition: string,
  pace: RequestPace,
): Promise<CosmosViewer | null> {
  const result = await cosmosGraphql(
    partition,
    pace,
    "PondViewer",
    VIEWER_QUERY,
    {},
    CosmosMeDataSchema,
  );
  if (!result.ok) return null;
  return viewerFromMeData(result.json);
}

type FetchPage = (
  pageCursor: string | undefined,
) => Promise<JsonResult<LibraryPage>>;

export async function harvestCosmosLibrary(
  args: ListHarvestArgs,
  partition?: string,
): Promise<ListHarvestResult> {
  const jar = partition ?? (await partitionForIngest("cosmos"));
  const pace = governed("cosmos");
  const viewer = await fetchCosmosViewer(jar, pace);
  const userId = Number(viewer?.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return { ok: false, reason: "auth_required" };
  }
  return harvestCosmosPages(args, async (pageCursor) => {
    const result = await cosmosGraphql(
      jar,
      pace,
      "PondLibrary",
      LIBRARY_QUERY,
      { userId, pageSize: PAGE_SIZE, pageCursor },
      CosmosLibraryDataSchema,
    );
    return result.ok
      ? { ok: true, json: pageFromLibrary(result.json) }
      : result;
  });
}

export function harvestCosmosCollection(
  args: ListHarvestArgs,
  partition: string,
  collection: OwnedCollection,
): Promise<ListHarvestResult> {
  const pace = governed("cosmos");
  return harvestCosmosPages(args, async (pageCursor) => {
    const result = await cosmosGraphql(
      partition,
      pace,
      "PondCollection",
      COLLECTION_QUERY,
      {
        pageSize: PAGE_SIZE,
        pageCursor,
        input: {
          slug: collection.slug,
          ownerUsername: collection.ownerUsername,
        },
      },
      CosmosClusterConnectionsDataSchema,
    );
    return result.ok
      ? { ok: true, json: pageFromClusterConnections(result.json) }
      : result;
  });
}

async function harvestCosmosPages(
  args: ListHarvestArgs,
  fetchPage: FetchPage,
): Promise<ListHarvestResult> {
  const known = new Set(args.knownIds.map(String));
  const earlyStopEnabled = args.earlyStop !== false && known.size > 0;
  const entries = [];
  let pageCursor = args.resumeCursor;
  let knownPageStreak = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchPage(pageCursor);
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) {
        return { ok: false, reason: "auth_required" };
      }
      if (page > 0) break;
      return {
        ok: false,
        reason: result.status === 429 ? "rate_limited" : "no_match",
      };
    }
    const pageData = result.json;
    if (
      page === 0 &&
      pageData.entries.length === 0 &&
      !pageData.nextPageCursor
    ) {
      log.info("[pond cosmos-api] list empty");
      return { ok: true, entries: [], reachedEnd: true, seen: 0 };
    }
    let pageFresh = 0;
    for (const entry of pageData.entries) {
      if (!known.has(entry.sourceId)) pageFresh += 1;
      entries.push(entry);
    }
    if (earlyStopEnabled && pageData.entries.length > 0 && pageFresh === 0) {
      knownPageStreak += 1;
      if (knownPageStreak >= 2) {
        return { ok: true, entries, reachedEnd: true, seen: entries.length };
      }
    } else {
      knownPageStreak = 0;
    }
    if (!pageData.nextPageCursor) {
      log.info(`[pond cosmos-api] list entries=${entries.length}`);
      return { ok: true, entries, reachedEnd: true, seen: entries.length };
    }
    pageCursor = pageData.nextPageCursor;
    await sleep(400);
  }
  log.info(`[pond cosmos-api] list unfinished entries=${entries.length}`);
  const result: ListHarvestResult = {
    ok: true,
    entries,
    reachedEnd: false,
    seen: entries.length,
  };
  if (pageCursor) result.resumeCursor = pageCursor;
  return result;
}

export async function listCosmosCollections(
  partition: string,
): Promise<
  | { ok: true; collections: Array<OwnedCollection> }
  | { ok: false; status: number }
> {
  const pace = governed("cosmos");
  const viewer = await fetchCosmosViewer(partition, pace);
  if (!viewer) return { ok: false, status: 401 };
  const userId = Number(viewer.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return { ok: false, status: 401 };
  }

  const collections: Array<OwnedCollection> = [];
  let pageCursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await cosmosGraphql(
      partition,
      pace,
      "PondClusters",
      CLUSTERS_QUERY,
      { userId, pageSize: PAGE_SIZE, pageCursor },
      CosmosClustersDataSchema,
    );
    if (!result.ok) return result;
    const pageData = pageFromClusters(result.json);
    for (const collection of pageData.collections) {
      collections.push({
        ...collection,
        ownerUsername: collection.ownerUsername ?? viewer.handle,
      });
    }
    if (!pageData.nextPageCursor) return { ok: true, collections };
    pageCursor = pageData.nextPageCursor;
    await sleep(250);
  }
  return { ok: true, collections };
}

interface GraphqlVariables {
  userId?: number;
  pageSize?: number;
  pageCursor?: string;
  input?: { slug: string; ownerUsername: string };
}

async function cosmosGraphql<T>(
  partition: string,
  pace: RequestPace,
  operationName: string,
  query: string,
  variables: GraphqlVariables,
  schema: z.ZodType<T>,
): Promise<JsonResult<T>> {
  const tokens = tokenSource(partition, pace);
  const token = await cosmosAccessToken(tokens);
  if (!token) return { ok: false, status: 401 };
  const result = await postGraphql(
    partition,
    pace,
    token,
    operationName,
    query,
    variables,
    schema,
  );
  if (result.ok || result.status !== 401) return result;
  /** Cosmos can end an access token before its `exp`, so a rejection gets one refresh and one retry. */
  const retryToken = await cosmosAccessToken(tokens, { force: true });
  if (!retryToken) return result;
  return postGraphql(
    partition,
    pace,
    retryToken,
    operationName,
    query,
    variables,
    schema,
  );
}

async function postGraphql<T>(
  partition: string,
  pace: RequestPace,
  token: string,
  operationName: string,
  query: string,
  variables: GraphqlVariables,
  schema: z.ZodType<T>,
): Promise<JsonResult<T>> {
  const ses = session.fromPartition(partition);
  ses.setUserAgent(CHROME_UA);
  const url = `${GRAPHQL_URL}?q=${encodeURIComponent(operationName)}`;
  let res: Response;
  try {
    res = await pace(() =>
      ses.fetch(url, {
        method: "POST",
        headers: {
          accept: "application/graphql-response+json,application/json;q=0.9",
          "content-type": "application/json",
          "x-client-name": COSMOS_CLIENT_NAME,
          origin: "https://www.cosmos.so",
          referer: "https://www.cosmos.so/",
          authorization: `Bearer ${token}`,
          "user-agent": CHROME_UA,
        },
        body: JSON.stringify({ operationName, query, variables }),
      }),
    );
  } catch (error) {
    log.warn("[pond cosmos-api] fetch threw", operationName, error);
    return { ok: false, status: 0 };
  }
  if (res.status === 429) return { ok: false, status: 429 };
  const text = await res.text();
  let envelope: z.infer<typeof GraphqlEnvelopeSchema>;
  try {
    envelope = GraphqlEnvelopeSchema.parse(JSON.parse(text));
  } catch {
    return { ok: false, status: res.status || 0 };
  }
  if (
    envelope.errors?.some(
      (error) => error.extensions?.code === "AUTHENTICATION",
    )
  ) {
    return { ok: false, status: 401 };
  }
  if ((envelope.errors?.length ?? 0) > 0) {
    log.warn(
      "[pond cosmos-api] graphql errors",
      operationName,
      envelope.errors?.map((error) => ({
        message: error.message,
        code: error.extensions?.code,
      })),
    );
    return { ok: false, status: res.status || 400 };
  }
  if (!res.ok) return { ok: false, status: res.status };
  try {
    return { ok: true, json: schema.parse(envelope.data ?? {}) };
  } catch {
    return { ok: false, status: res.status || 0 };
  }
}

/** Refreshed tokens by partition, since the refresh replies in its body and the cookie can still hold the lapsed one. */
const refreshedTokens = new Map<string, string>();

function tokenSource(partition: string, pace: RequestPace): CosmosTokenSource {
  return {
    async held() {
      const cookie = await cookieAccessToken(partition);
      const refreshed = refreshedTokens.get(partition);
      /** A newer cookie means you signed in again, so it wins over a token refreshed earlier. */
      return [cookie, refreshed].filter(
        (token): token is string => token !== null && token !== undefined,
      );
    },
    refresh: (trigger) => refreshAccessToken(partition, pace, trigger),
    remember(accessToken) {
      refreshedTokens.set(partition, accessToken);
    },
    now: Date.now,
  };
}

async function cookieAccessToken(partition: string): Promise<string | null> {
  try {
    const cookies = await session.fromPartition(partition).cookies.get({});
    const hit = cookies.find((cookie) => cookie.name === "csms_accessToken");
    return hit && hit.value.length > 0 ? hit.value : null;
  } catch (error) {
    log.warn("[pond cosmos-api] cookies.get failed", error);
    return null;
  }
}

/** Sends the session's cookies to the route Cosmos's web client refreshes through, and keeps any cookie it rotates. */
async function refreshAccessToken(
  partition: string,
  pace: RequestPace,
  trigger: CosmosRefreshTrigger,
): Promise<CosmosRefreshResult> {
  const ses = session.fromPartition(partition);
  ses.setUserAgent(CHROME_UA);
  let res: Response;
  try {
    res = await pace(() =>
      ses.fetch(REFRESH_URL, {
        method: "GET",
        credentials: "include",
        headers: {
          accept: "application/json",
          "x-cosmos-refresh-trigger": trigger,
          referer: "https://www.cosmos.so/",
          "user-agent": CHROME_UA,
        },
      }),
    );
  } catch (error) {
    log.warn("[pond cosmos-api] token refresh threw", error);
    return { ok: false, reason: "transient" };
  }
  const result = refreshResultFromResponse(res.status, await res.text());
  if (!result.ok) {
    log.info(`[pond cosmos-api] token refresh ${result.reason}`, res.status);
  }
  return result;
}
