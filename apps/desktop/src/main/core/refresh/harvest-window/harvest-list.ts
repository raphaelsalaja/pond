import { setTimeout as sleep } from "node:timers/promises";
import { MEDIA_TYPES } from "@pond/schema/db";
import type { ImportCollection, Source } from "@pond/schema/db";
import { isJsonValue } from "@pond/schema/json";
import type { JsonValue } from "@pond/schema/json";
import { LIST_KINDS } from "@pond/schema/list-kinds";
import type { ImportCollectionOption } from "@shared/import-scope";
import log from "electron-log/main.js";
import { z } from "zod";
import {
  markAtRisk,
  report,
  sourcePausedUntil,
} from "../../pipeline/rate-governor";
import { TURN_WAIT_MS } from "../../pipeline/request-pace";
import { addCollectionEntry } from "../harvest/collection-entries";
import {
  formatCollectionResume,
  parseCollectionResume,
} from "../harvest/collection-resume";
import type { PendingCollection } from "../harvest/collection-resume";
import { buildCosmosListExpression, COSMOS_LIST_URL } from "../harvest/cosmos";
import {
  buildDribbbleListExpression,
  dribbbleLikesUrl,
} from "../harvest/dribbble/list";
import {
  buildFacebookCollectionsExpression,
  buildFacebookListExpression,
  FACEBOOK_LIST_URL,
  facebookCollectionUrl,
} from "../harvest/facebook/list";
import { captureFromPageDom } from "../harvest/from-page";
import {
  buildGithubStarsExpression,
  githubStarsUrl,
} from "../harvest/github/list";
import {
  buildInstagramCollectionsExpression,
  buildInstagramLikesExpression,
  buildInstagramListExpression,
  INSTAGRAM_HOME_URL,
  INSTAGRAM_LIKES_URL,
  listInstagramCollections,
} from "../harvest/instagram";
import { readCollectionsReply } from "../harvest/lib/collections-reply";
import type { CollectionFailureReason } from "../harvest/lib/collections-reply";
import {
  buildLinkedInListExpression,
  LINKEDIN_LIST_URL,
} from "../harvest/linkedin/list";
import type {
  ListEntry,
  ListHarvestArgs,
  ListHarvestResult,
} from "../harvest/list-types";
import {
  buildMarkedListExpression,
  MARKED_LIST_URL,
} from "../harvest/marked/list";
import {
  buildPinterestListExpression,
  pinterestProfileUrl,
} from "../harvest/pinterest";
import { buildRedditListExpression, redditSavedUrl } from "../harvest/reddit";
import {
  buildThreadsListExpression,
  THREADS_LIST_URL,
} from "../harvest/threads";
import {
  buildTiktokCollectionsExpression,
  buildTiktokListExpression,
  tiktokCollectionUrl,
  tiktokFavouritesUrl,
} from "../harvest/tiktok";
import {
  buildReadBookmarkFoldersExpression,
  parseBookmarkFolders,
  TWITTER_BOOKMARKS_URL,
} from "../harvest/twitter";
import {
  buildUnsplashListExpression,
  UNSPLASH_LIST_URL,
} from "../harvest/unsplash/list";
import {
  buildYoutubeListExpression,
  parseYoutubePlaylists,
  READ_YOUTUBE_INITIAL_DATA,
  YOUTUBE_LIST_URLS,
  YOUTUBE_PLAYLISTS_URL,
  youtubePlaylistUrl,
} from "../harvest/youtube";
import { NAV_TIMEOUT_MS } from "./constants";
import {
  looksLikeAuthWall,
  looksLikeChallenge,
  navigateWithTimeout,
  waitPastInterstitial,
} from "./navigation";
import { runOnSourcePage } from "./page-run";
import { PAGE_TIMED_OUT, runPageWalk } from "./page-walk";
import { leaseWindow } from "./pool";

const LIST_TIMEOUT_MS = 90_000;

/** A poll that lands mid-navigation fails; the next tick reads the stats again. */
function ignoreMissedProgressPoll(): void {}

interface SourceListArgs extends ListHarvestArgs {
  accountKey?: string;
  /** Facebook, Instagram and TikTok: walks one saved collection. */
  collectionId?: string;
  /** TikTok puts the collection name in its URL. */
  collectionName?: string;
}

const OptionalText = z.string().optional().catch(undefined);
const OptionalCount = z.number().optional().catch(undefined);
const StatsTextSchema = z.string().catch("");

const HarvestStatsSchema = z
  .object({
    phase: OptionalText,
    collected: OptionalCount,
    fresh: OptionalCount,
  })
  .nullable()
  .catch(null);

type ListHarvestProgress = NonNullable<z.infer<typeof HarvestStatsSchema>>;

const OptionalListKinds = z
  .array(z.enum(LIST_KINDS))
  .optional()
  .catch(undefined);

/** `page` and `meta` hold what a single-post harvest would read; `listEntries` turns them into the Capture. */
export const ListEntrySchema = z
  .object({
    sourceId: z.string(),
    url: z.string(),
    savedAt: OptionalText,
    title: OptionalText,
    description: OptionalText,
    author: OptionalText,
    mediaUrl: OptionalText,
    mediaUrls: z
      .array(
        z.object({
          url: z.string(),
          type: z.enum(MEDIA_TYPES).optional().catch(undefined),
          poster: OptionalText,
        }),
      )
      .optional()
      .catch(undefined),
    mediaType: z.enum(MEDIA_TYPES).optional().catch(undefined),
    listKinds: OptionalListKinds,
    meta: z.json().optional().catch(undefined),
    page: z.json().optional().catch(undefined),
  })
  .nullable()
  .catch(null);

const FailureSchema = z
  .object({
    stage: z.enum(["page_load", "page_read", "list_request"]),
    cause: z.enum(["sign_in", "checkpoint", "refused", "held"]),
    status: OptionalCount,
  })
  .optional()
  .catch(undefined);

const ListResultSchema = z
  .union([
    z.object({
      ok: z.literal(true),
      entries: z.array(ListEntrySchema).catch([]),
      reachedEnd: z.boolean().catch(false),
      seen: OptionalCount,
      resumeCursor: OptionalText,
      complete: z.boolean().optional().catch(undefined),
      failure: FailureSchema,
    }),
    z.object({
      ok: z.literal(false),
      reason: z
        .enum([
          "auth_required",
          "no_match",
          "timeout",
          "unknown",
          "rate_limited",
          "page_error",
        ])
        .catch("unknown"),
      retryAfterSec: OptionalCount,
      error: OptionalText,
      failure: FailureSchema,
    }),
  ])
  .nullable()
  .catch(null);

/** Sources whose list walk runs the single-post parser on the same object a single post returns. */
const WHOLE_POST_LISTS: ReadonlySet<Source> = new Set([
  "instagram",
  "marked",
  "unsplash",
]);

export function listEntries(
  source: Source,
  rows: ReadonlyArray<z.infer<typeof ListEntrySchema>>,
): Array<ListEntry> {
  return rows.flatMap((row) => {
    if (!row) return [];
    const { meta, page, ...entry } = row;
    const whole = page ?? (meta === undefined ? undefined : row);
    if (!WHOLE_POST_LISTS.has(source) || whole === undefined) return [entry];
    const capture = captureFromPageDom(whole, {
      source,
      url: entry.url,
      sourceId: entry.sourceId,
    });
    return [capture ? { ...entry, capture } : entry];
  });
}

function readStats(raw: string): ListHarvestProgress | null {
  try {
    return HarvestStatsSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** A Source the governor parked can't answer who is signed in, which would otherwise read as a sign-out. */
function parkedOr(
  source: Source,
  result: ListHarvestResult,
): ListHarvestResult {
  return !result.ok && sourcePausedUntil(source) > 0
    ? { ok: false, reason: "rate_limited" }
    : result;
}

/** Lists read from the Source's API without a window; null for Sources that need one. */
async function harvestDirectList(
  source: Source,
  args: SourceListArgs,
  partition: string | undefined,
): Promise<ListHarvestResult | null> {
  if (source === "reddit") {
    const { harvestRedditLists } = await import("../harvest/reddit/api");
    return harvestRedditLists(args, partition);
  }
  if (source === "cosmos") {
    const { harvestCosmosLibrary } = await import("../harvest/cosmos/api");
    return harvestCosmosLibrary(args, partition);
  }
  if (source === "substack") {
    const { harvestSubstackLists } = await import("../harvest/substack/api");
    return harvestSubstackLists(args, partition);
  }
  if (source === "tumblr") {
    const { harvestTumblrLikes } = await import("../harvest/tumblr/api");
    return harvestTumblrLikes(args, partition);
  }
  if (source === "savee") {
    const { harvestSaveeItems } = await import("../harvest/savee/api");
    return harvestSaveeItems(args, partition);
  }
  if (source === "behance") {
    const { harvestBehanceAppreciations } =
      await import("../harvest/behance/api");
    return harvestBehanceAppreciations(args, partition);
  }
  if (source === "vimeo") {
    const { harvestVimeoLists } = await import("../harvest/vimeo/api");
    return harvestVimeoLists(args, partition);
  }
  if (source === "bluesky") {
    const { harvestBlueskyLists } = await import("../harvest/bluesky/api");
    return harvestBlueskyLists(args, args.accountKey, partition);
  }
  if (source === "arena") {
    const { harvestArenaBlocks } = await import("../harvest/arena/list");
    return harvestArenaBlocks(args, partition);
  }
  return null;
}

export async function harvestSourceList(
  source: Source,
  args: SourceListArgs,
  opts: {
    onProgress?: (p: ListHarvestProgress) => void;
    partition?: string;
  } = {},
): Promise<ListHarvestResult> {
  const direct = await harvestDirectList(source, args, opts.partition);
  if (direct) return parkedOr(source, direct);
  const target = listUrlForSource(source, args);
  if (!target) {
    return { ok: false, reason: "no_match" };
  }
  const lease = await leaseWindow(source, { partition: opts.partition });
  try {
    const navOk = await navigateWithTimeout(lease.win, target, NAV_TIMEOUT_MS);
    if (!navOk) {
      return { ok: false, reason: "timeout" };
    }
    if (!(await waitPastInterstitial(lease.win, 20_000))) {
      return { ok: false, reason: "timeout" };
    }
    const landedUrl = lease.win.webContents.getURL();
    const challenge = looksLikeChallenge(landedUrl);
    if (challenge) {
      markAtRisk(source, challenge.kind, `harvest landed on ${challenge.kind}`);
      return {
        ok: false,
        reason: "auth_required",
        failure: { stage: "page_load", cause: "checkpoint" },
      };
    }
    if (looksLikeAuthWall(landedUrl)) {
      return {
        ok: false,
        reason: "auth_required",
        failure: { stage: "page_load", cause: "sign_in" },
      };
    }
    const expr = buildListExpressionFor(source, args);
    if (!expr) {
      return { ok: false, reason: "no_match" };
    }

    let stopPolling = false;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let lastStats: ListHarvestProgress | null = null;
    {
      let lastCollected = -1;
      pollInterval = setInterval(() => {
        if (stopPolling) return;
        if (lease.win.isDestroyed()) {
          if (pollInterval) clearInterval(pollInterval);
          return;
        }
        void lease.win.webContents
          .executeJavaScript(
            "JSON.stringify(globalThis.__pondHarvestStats ?? null)",
            true,
          )
          .then((raw) => {
            const stats = readStats(StatsTextSchema.parse(raw));
            if (!stats) return;
            lastStats = stats;
            if (
              opts.onProgress &&
              stats.collected !== undefined &&
              stats.collected !== lastCollected
            ) {
              lastCollected = stats.collected;
              opts.onProgress(stats);
            }
          })
          .catch(ignoreMissedProgressPoll);
      }, 1500);
    }

    await lease.win.webContents
      .executeJavaScript(
        "globalThis.__pondHarvestAbort = false; globalThis.__pondHarvestPartial = null; globalThis.__pondHarvestCursor = null;",
        true,
      )
      .catch(() => {});
    const raw = await runPageWalk(
      lease.win,
      source,
      expr,
      LIST_TIMEOUT_MS,
    ).finally(() => {
      stopPolling = true;
      if (pollInterval) clearInterval(pollInterval);
    });

    if (raw === PAGE_TIMED_OUT) {
      log.warn("[pond list]", source, "harvest timed out", lastStats);
      await lease.win.webContents
        .executeJavaScript("globalThis.__pondHarvestAbort = true;", true)
        .catch(() => {});
      await sleep(750);
      /** Read before the entries: a page that lands in between is re-read next run rather than skipped. */
      const resumeCursor = await readHarvestCursor(lease.win);
      const partial = await readHarvestPartial(source, lease.win);
      if (partial && partial.length > 0) {
        log.info(
          `[pond list] ${source} recovered ${partial.length} entries after timeout${resumeCursor ? "; resumes next sync" : ""}`,
        );
        return resumeCursor
          ? { ok: true, entries: partial, reachedEnd: false, resumeCursor }
          : { ok: true, entries: partial, reachedEnd: false };
      }
      return { ok: false, reason: "timeout" };
    }

    const parsed = ListResultSchema.parse(raw);
    if (!parsed) {
      return { ok: false, reason: "no_match" };
    }
    if (!parsed.ok) {
      if (parsed.error === "checkpoint") {
        markAtRisk(source, "checkpoint", "list walk hit a checkpoint");
      }
      /** A 429 already parked the Source; a site can also turn the walk away without one. */
      if (parsed.reason === "rate_limited" && sourcePausedUntil(source) === 0) {
        const { cooldownMs } = report(source, {
          ok: false,
          rateLimited: true,
          retryAfterSec: parsed.retryAfterSec,
        });
        log.warn(
          `[pond list:${source}] rate limited; backing off ${Math.round(cooldownMs / 1000)}s`,
        );
      }
      return parsed;
    }
    const result: Extract<ListHarvestResult, { ok: true }> = {
      ok: true,
      entries: listEntries(source, parsed.entries),
      reachedEnd: parsed.reachedEnd,
    };
    if (parsed.resumeCursor) {
      result.resumeCursor = parsed.resumeCursor;
    }
    if (parsed.complete) {
      result.complete = true;
    }
    if (parsed.failure) {
      result.failure = parsed.failure;
    }
    if (parsed.seen !== undefined) {
      result.seen = parsed.seen;
    } else {
      const collected = await readHarvestCollected(lease.win);
      if (collected !== null) {
        result.seen = collected;
      }
    }
    log.info(
      `[pond list] ${source} read ${result.entries.length} (reachedEnd=${result.reachedEnd})`,
    );
    if (!result.failure) report(source, { ok: true });
    return result;
  } catch (error) {
    log.warn("[pond list]", source, "unexpected error", error);
    return { ok: false, reason: "unknown" };
  } finally {
    lease.release();
  }
}

async function readHarvestCollected(
  win: Electron.BrowserWindow,
): Promise<number | null> {
  try {
    const raw: unknown = await win.webContents.executeJavaScript(
      "JSON.stringify(globalThis.__pondHarvestStats ?? null)",
      true,
    );
    return readStats(StatsTextSchema.parse(raw))?.collected ?? null;
  } catch {
    return null;
  }
}

async function readHarvestCursor(
  win: Electron.BrowserWindow,
): Promise<string | undefined> {
  try {
    const raw: unknown = await win.webContents.executeJavaScript(
      "globalThis.__pondHarvestCursor ?? null",
      true,
    );
    return OptionalText.parse(raw ?? undefined) || undefined;
  } catch {
    return undefined;
  }
}

async function readHarvestPartial(
  source: Source,
  win: Electron.BrowserWindow,
): Promise<Array<ListEntry> | null> {
  try {
    const raw: unknown = await win.webContents.executeJavaScript(
      "JSON.stringify(globalThis.__pondHarvestPartial ?? null)",
      true,
    );
    const rows = z
      .array(ListEntrySchema)
      .catch([])
      .parse(JSON.parse(StatsTextSchema.parse(raw)));
    const entries = listEntries(source, rows);
    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}

function listUrlForSource(
  source: Source,
  { accountKey, collectionId, collectionName }: SourceListArgs,
): string | null {
  switch (source) {
    case "youtube":
      return YOUTUBE_LIST_URLS[0];
    case "cosmos":
      return COSMOS_LIST_URL;
    case "arena":
      return null;
    case "pinterest":
      return accountKey ? pinterestProfileUrl(accountKey) : null;
    case "instagram":
      return INSTAGRAM_HOME_URL;
    case "tiktok":
      if (!accountKey) return null;
      return collectionId
        ? tiktokCollectionUrl(accountKey, {
            id: collectionId,
            name: collectionName ?? "",
          })
        : tiktokFavouritesUrl(accountKey);
    case "twitter":
      return null;
    case "reddit":
      return accountKey ? redditSavedUrl(accountKey) : null;
    case "threads":
      return THREADS_LIST_URL;
    case "github":
      return accountKey ? githubStarsUrl(accountKey) : null;
    case "substack":
      return null;
    case "tumblr":
      return null;
    case "savee":
      return null;
    case "behance":
      return null;
    case "vimeo":
      return null;
    case "dribbble":
      return accountKey ? dribbbleLikesUrl(accountKey) : null;
    case "unsplash":
      return UNSPLASH_LIST_URL;
    case "bluesky":
      return null;
    case "marked":
      return MARKED_LIST_URL;
    case "linkedin":
      return LINKEDIN_LIST_URL;
    case "facebook":
      return collectionId
        ? facebookCollectionUrl(collectionId)
        : FACEBOOK_LIST_URL;
    case "mymind":
      return null;
    case "web":
      return null;
    case "local":
      return null;
  }
}

function buildListExpressionFor(
  source: Source,
  args: SourceListArgs,
): string | null {
  switch (source) {
    case "youtube":
      return buildYoutubeListExpression(args);
    case "cosmos":
      return buildCosmosListExpression(args);
    case "arena":
      return null;
    case "pinterest":
      return buildPinterestListExpression(args);
    case "instagram":
      return buildInstagramListExpression(args);
    case "tiktok":
      return buildTiktokListExpression(args);
    case "twitter":
      return null;
    case "reddit":
      return buildRedditListExpression(args);
    case "threads":
      return buildThreadsListExpression(args);
    case "github":
      return buildGithubStarsExpression(args);
    case "substack":
      return null;
    case "tumblr":
      return null;
    case "savee":
      return null;
    case "behance":
      return null;
    case "vimeo":
      return null;
    case "dribbble":
      return buildDribbbleListExpression(args);
    case "unsplash":
      return buildUnsplashListExpression(args);
    case "bluesky":
      return null;
    case "marked":
      return buildMarkedListExpression(args);
    case "linkedin":
      return buildLinkedInListExpression(args);
    case "facebook":
      return buildFacebookListExpression(args);
    case "mymind":
      return null;
    case "web":
      return null;
    case "local":
      return null;
  }
}

type PartialEntries = Awaited<ReturnType<typeof readHarvestPartial>>;
type ListFailure = Extract<
  NonNullable<z.infer<typeof ListResultSchema>>,
  { ok: false }
>;

function recoveredLikes(
  partial: PartialEntries,
  cause: string,
): ListHarvestResult | null {
  if (!partial || partial.length === 0) return null;
  log.info(
    `[pond list] instagram likes recovered ${partial.length} entries after ${cause}`,
  );
  return { ok: true, entries: partial, reachedEnd: false };
}

export async function settleInstagramLikesFailure(
  failure: ListFailure,
  readPartial: () => Promise<PartialEntries>,
): Promise<ListHarvestResult> {
  log.warn(
    `[pond list] instagram likes stopped: ${failure.reason}${failure.error ? ` (${failure.error})` : ""}`,
  );
  if (failure.reason === "page_error") {
    const recovered = recoveredLikes(await readPartial(), "a page error");
    if (recovered) return recovered;
  }
  return failure;
}

type CollectionListResult =
  | { ok: true; collections: Array<ImportCollectionOption> }
  | { ok: false; reason: CollectionFailureReason; detail?: string };

/** Pinterest and TikTok read collections off your profile, so they need the username first. */
export function collectionsNeedHandle(source: Source): boolean {
  return source === "pinterest" || source === "tiktok";
}

export async function listSourceCollections(
  source: Source,
  opts: { partition: string; accountKey?: string | undefined },
): Promise<CollectionListResult> {
  if (sourcePausedUntil(source) > 0) {
    return { ok: false, reason: "rate_limited" };
  }
  const result = await readSourceCollections(source, opts);
  if (!result.ok) {
    log.warn(
      `[pond collections] ${source} list failed: ${result.reason}${result.detail ? ` (${result.detail})` : ""}`,
    );
    if (result.reason === "checkpoint") {
      markAtRisk(source, "checkpoint", "collection list hit a checkpoint");
    }
  }
  return result;
}

async function readSourceCollections(
  source: Source,
  opts: { partition: string; accountKey?: string | undefined },
): Promise<CollectionListResult> {
  switch (source) {
    case "pinterest": {
      if (!opts.accountKey) return { ok: false, reason: "unknown" };
      const { listPinterestBoards } =
        await import("../harvest/pinterest/resource");
      const result = await listPinterestBoards(opts.partition, opts.accountKey);
      if (!result.ok) return result;
      return {
        ok: true,
        collections: result.boards.map((board) => ({
          id: board.id,
          name: board.name,
          itemCount: board.pinCount,
        })),
      };
    }
    case "youtube": {
      const run = await runOnSourcePage(
        "youtube",
        YOUTUBE_PLAYLISTS_URL,
        READ_YOUTUBE_INITIAL_DATA,
        { partition: opts.partition },
      );
      if (!run.ok) return pageRunFailure(run.reason);
      return {
        ok: true,
        collections: parseYoutubePlaylists(parseJsonText(run.value)),
      };
    }
    case "instagram": {
      const result = await listInstagramCollections(async (url) => {
        const run = await runOnSourcePage(
          "instagram",
          url,
          buildInstagramCollectionsExpression(),
          { partition: opts.partition },
        );
        return run.ok
          ? readCollectionsReply(run.value)
          : pageRunFailure(run.reason);
      });
      if (result.ok) return result;
      return result.detail
        ? { ok: false, reason: result.reason, detail: result.detail }
        : { ok: false, reason: result.reason };
    }
    case "cosmos": {
      const { listCosmosCollections } = await import("../harvest/cosmos/api");
      const result = await listCosmosCollections(opts.partition);
      if (result.ok) {
        return {
          ok: true,
          collections: result.collections.map(({ id, name, itemCount }) => ({
            id,
            name,
            itemCount,
          })),
        };
      }
      return result.status === 401 || result.status === 403
        ? { ok: false, reason: "auth_required" }
        : { ok: false, reason: "unknown", detail: `api ${result.status}` };
    }
    case "tiktok": {
      if (!opts.accountKey) return { ok: false, reason: "unknown" };
      const run = await runOnSourcePage(
        "tiktok",
        tiktokFavouritesUrl(opts.accountKey),
        buildTiktokCollectionsExpression(),
        { partition: opts.partition, timeoutMs: 60_000 },
      );
      if (!run.ok) return pageRunFailure(run.reason);
      return readCollectionsReply(run.value);
    }
    case "facebook": {
      const run = await runOnSourcePage(
        "facebook",
        FACEBOOK_LIST_URL,
        buildFacebookCollectionsExpression(),
        { partition: opts.partition },
      );
      if (!run.ok) return pageRunFailure(run.reason);
      return readCollectionsReply(run.value);
    }
    case "twitter": {
      const run = await runOnSourcePage(
        "twitter",
        TWITTER_BOOKMARKS_URL,
        buildReadBookmarkFoldersExpression(),
        { partition: opts.partition },
      );
      if (!run.ok) return pageRunFailure(run.reason);
      return { ok: true, collections: parseBookmarkFolders(run.value) };
    }
    default:
      return { ok: false, reason: "unknown" };
  }
}

function pageRunFailure(
  reason: "auth_required" | "timeout" | "unknown",
): Extract<CollectionListResult, { ok: false }> {
  if (reason === "auth_required") return { ok: false, reason };
  return { ok: false, reason: "unknown", detail: `page run ${reason}` };
}

function parseJsonText(value: JsonValue): JsonValue {
  try {
    const parsed: unknown = JSON.parse(StatsTextSchema.parse(value));
    return isJsonValue(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function harvestSourceCollections(
  source: Source,
  collections: ReadonlyArray<ImportCollection>,
  args: SourceListArgs,
  opts: { partition: string },
): Promise<ListHarvestResult> {
  const walkEach = (harvestOne: Parameters<typeof harvestEachCollection>[3]) =>
    harvestEachCollection(source, collections, args.resumeCursor, harvestOne);
  switch (source) {
    case "pinterest": {
      const { harvestPinterestBoards } =
        await import("../harvest/pinterest/resource");
      return harvestPinterestBoards(args, collections, opts.partition);
    }
    case "youtube":
      return walkEach((collection) =>
        harvestYoutubePlaylist(collection.id, args, opts),
      );
    case "facebook":
    case "instagram":
      return walkEach((collection, cursor) =>
        harvestSourceList(
          source,
          { ...args, collectionId: collection.id, resumeCursor: cursor },
          { partition: opts.partition },
        ),
      );
    case "cosmos": {
      const { harvestCosmosCollection, listCosmosCollections } =
        await import("../harvest/cosmos/api");
      const listed = await listCosmosCollections(opts.partition);
      if (!listed.ok) {
        return parkedOr(source, {
          ok: false,
          reason:
            listed.status === 401 || listed.status === 403
              ? "auth_required"
              : "unknown",
        });
      }
      const byId = new Map(
        listed.collections.map((collection) => [collection.id, collection]),
      );
      return walkEach(async (collection, cursor) => {
        const cosmos = byId.get(collection.id);
        if (!cosmos) return { ok: false, reason: "no_match" };
        return harvestCosmosCollection(
          { ...args, resumeCursor: cursor },
          opts.partition,
          cosmos,
        );
      });
    }
    case "tiktok":
      return walkEach((collection, cursor) =>
        harvestSourceList(
          source,
          {
            ...args,
            resumeCursor: cursor,
            collectionId: collection.id,
            collectionName: collection.name,
          },
          { partition: opts.partition },
        ),
      );
    default:
      return { ok: false, reason: "no_match" };
  }
}

/**
 * Walks collections one at a time; a missing collection is skipped and a sign-out stops the run. A rate limit
 * also stops it, but keeps what was read. `resumeCursor` names the collections the next run still has to read.
 */
export async function harvestEachCollection(
  source: Source,
  collections: ReadonlyArray<ImportCollection>,
  resumeCursor: string | undefined,
  harvestOne: (
    collection: ImportCollection,
    cursor: string | undefined,
  ) => Promise<ListHarvestResult>,
): Promise<ListHarvestResult> {
  const cursors = new Map(
    parseCollectionResume(resumeCursor).map(({ id, cursor }) => [id, cursor]),
  );
  const resumed = collections.filter(({ id }) => cursors.has(id));
  const queue = resumed.length > 0 ? resumed : collections;
  const entries = new Map<string, ListEntry>();
  const pending: Array<PendingCollection> = [];
  let canContinue = false;
  let failed: Extract<ListHarvestResult, { ok: false }> | null = null;
  let limited = false;
  for (const collection of queue) {
    const startedAt = cursors.get(collection.id) ?? "";
    /** Opening the next collection would hold everything read so far until the Source is free again. */
    limited ||=
      entries.size > 0 && sourcePausedUntil(source) - Date.now() > TURN_WAIT_MS;
    if (limited) {
      pending.push({ id: collection.id, cursor: startedAt });
      continue;
    }
    const result = await harvestOne(collection, startedAt || undefined);
    if (!result.ok) {
      if (result.reason === "auth_required") return result;
      pending.push({ id: collection.id, cursor: startedAt });
      if (result.reason === "rate_limited") {
        if (entries.size === 0) return result;
        limited = true;
        continue;
      }
      log.warn(
        `[pond list] ${source} collection ${collection.id} failed: ${result.reason}`,
      );
      failed = result;
      continue;
    }
    for (const entry of result.entries) {
      addCollectionEntry(entries, entry.sourceId, entry, collection.id);
    }
    if (!result.reachedEnd) {
      pending.push({ id: collection.id, cursor: result.resumeCursor ?? "" });
      canContinue ||= Boolean(result.resumeCursor);
    }
  }
  /** A failed continuation succeeds empty, so the run forgets its place instead of retrying only this. */
  if (failed && entries.size === 0 && resumed.length === 0) return failed;
  const walked: Extract<ListHarvestResult, { ok: true }> = {
    ok: true,
    entries: [...entries.values()],
    reachedEnd: pending.length === 0,
  };
  /** When every unfinished collection would only fail again, the next run reads them all, so one that's gone can't hold up the rest. */
  if (limited || canContinue) {
    walked.resumeCursor = formatCollectionResume(pending);
  }
  if (limited) walked.limited = true;
  return walked;
}

export async function harvestInstagramLikedList(
  args: ListHarvestArgs,
  opts: { partition?: string } = {},
): Promise<ListHarvestResult> {
  /** The saved list may have used up the hour, and waiting would hold back what it read. */
  if (sourcePausedUntil("instagram") > 0) {
    return { ok: false, reason: "rate_limited" };
  }
  const lease = await leaseWindow("instagram", { partition: opts.partition });
  try {
    const navOk = await navigateWithTimeout(
      lease.win,
      INSTAGRAM_LIKES_URL,
      NAV_TIMEOUT_MS,
    );
    if (!navOk) return { ok: false, reason: "timeout" };
    const landedUrl = lease.win.webContents.getURL();
    const challenge = looksLikeChallenge(landedUrl);
    if (challenge) {
      markAtRisk(
        "instagram",
        challenge.kind,
        `likes harvest landed on ${challenge.kind}`,
      );
      return { ok: false, reason: "auth_required" };
    }
    if (looksLikeAuthWall(landedUrl)) {
      return { ok: false, reason: "auth_required" };
    }

    await lease.win.webContents
      .executeJavaScript(
        "globalThis.__pondHarvestAbort = false; globalThis.__pondHarvestPartial = null;",
        true,
      )
      .catch(() => {});
    const raw = await runPageWalk(
      lease.win,
      "instagram",
      buildInstagramLikesExpression(args),
      LIST_TIMEOUT_MS,
    );
    if (raw === PAGE_TIMED_OUT) {
      await lease.win.webContents
        .executeJavaScript("globalThis.__pondHarvestAbort = true;", true)
        .catch(() => {});
      await sleep(750);
      const partial = await readHarvestPartial("instagram", lease.win);
      return (
        recoveredLikes(partial, "timeout") ?? { ok: false, reason: "timeout" }
      );
    }
    const parsed = ListResultSchema.parse(raw);
    if (!parsed) {
      return { ok: false, reason: "no_match" };
    }
    if (!parsed.ok) {
      return await settleInstagramLikesFailure(parsed, () =>
        readHarvestPartial("instagram", lease.win),
      );
    }
    report("instagram", { ok: true });
    log.info(
      `[pond list] instagram likes read ${parsed.entries.length} (reachedEnd=${parsed.reachedEnd})`,
    );
    return {
      ok: true,
      entries: listEntries("instagram", parsed.entries),
      reachedEnd: parsed.reachedEnd,
      seen: parsed.seen ?? parsed.entries.length,
    };
  } catch (error) {
    log.warn("[pond list] instagram likes unexpected error", error);
    return { ok: false, reason: "unknown" };
  } finally {
    lease.release();
  }
}

export function harvestYoutubeLikedList(
  args: ListHarvestArgs,
  opts: { partition?: string } = {},
): Promise<ListHarvestResult> {
  return harvestYoutubePlaylist("LL", args, opts);
}

async function harvestYoutubePlaylist(
  listId: string,
  args: ListHarvestArgs,
  opts: { partition?: string } = {},
): Promise<ListHarvestResult> {
  const lease = await leaseWindow("youtube", { partition: opts.partition });
  try {
    const navOk = await navigateWithTimeout(
      lease.win,
      youtubePlaylistUrl(listId),
      NAV_TIMEOUT_MS,
    );
    if (!navOk) return { ok: false, reason: "timeout" };
    if (looksLikeAuthWall(lease.win.webContents.getURL())) {
      return { ok: false, reason: "auth_required" };
    }
    const expr = buildYoutubeListExpression(args);
    const raw = await runPageWalk(lease.win, "youtube", expr, LIST_TIMEOUT_MS);
    if (raw === PAGE_TIMED_OUT) {
      return { ok: false, reason: "timeout" };
    }
    const parsed = ListResultSchema.parse(raw);
    if (!parsed) return { ok: false, reason: "no_match" };
    if (!parsed.ok) return parsed;
    return {
      ok: true,
      entries: listEntries("youtube", parsed.entries),
      reachedEnd: parsed.reachedEnd,
    };
  } catch (error) {
    log.warn(`[pond list] youtube ${listId} unexpected error`, error);
    return { ok: false, reason: "timeout" };
  } finally {
    lease.release();
  }
}
