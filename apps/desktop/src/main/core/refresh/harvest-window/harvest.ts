import { setTimeout as sleep } from "node:timers/promises";
import type { Source } from "@pond/schema/db";
import { isJsonValue } from "@pond/schema/json";
import type { Capture } from "@pond/schema/raw";
import { sourceLabel } from "@pond/schema/sources";
import type { ReportDownloadActivity } from "@shared/download-activity";
import type { BrowserWindow } from "electron";
import log from "electron-log/main.js";
import { untilAborted } from "../../../lib/until-aborted";
import {
  AuthRequiredError,
  ChallengedError,
  EmptyHarvestError,
  RateLimitedError,
  TerminalError,
  TransientError,
} from "../../pipeline/extractors/errors";
import { markAtRisk } from "../../pipeline/rate-governor";
import { partitionForIngest } from "../../sync/accounts";
import { harvesterFor } from "../harvest";
import { HarvestFailureSchema } from "../harvest/from-page";
import {
  CHALLENGE_TIMEOUT_MS,
  HARVEST_TIMEOUT_MS,
  NAV_TIMEOUT_MS,
} from "./constants";
import {
  looksLikeAuthWall,
  navigateWithTimeout,
  readPageChallenge,
  waitPastInterstitial,
  waitPastPageChallenge,
} from "./navigation";
import type { PageChallenge } from "./navigation";
import { leaseWindow } from "./pool";

export {
  harvestTwitterBookmarkFolder,
  harvestTwitterBookmarks,
  harvestTwitterLikes,
} from "./harvest-bookmarks";
export {
  collectionsNeedHandle,
  harvestInstagramLikedList,
  harvestSourceCollections,
  harvestSourceList,
  harvestYoutubeLikedList,
  listSourceCollections,
} from "./harvest-list";
export { harvestThreadsList } from "./harvest-saved";

export interface HarvestArgs {
  url: string;
  source: Source;
  sourceId?: string;
  accountId?: string | null;
  reportActivity?: ReportDownloadActivity;
  isSignedIn?: (source: Source, partition: string) => Promise<boolean>;
  signal?: AbortSignal;
}

export interface HarvestResult {
  ok: boolean;
  capture?: Capture;
  sourceId?: string;
  reason?:
    | "navigate_failed"
    | "harvest_failed"
    | "auth_required"
    | "timeout"
    | "not_found"
    | "rate_limited"
    | "challenged"
    | "empty";
}

export type PageReadResult =
  | { ok: true; raw: unknown; sourceId: string }
  | {
      ok: false;
      reason: NonNullable<HarvestResult["reason"]>;
      sourceId: string;
    };

/**
 * Runs one in-page expression in a leased harvest window and hands back what it returned.
 * An abort gives the window back at once: a page can take over a minute to time out, and opening
 * another Library waits for every running harvest.
 */
export async function readHarvestPage(
  args: HarvestArgs,
  expression: (sourceId: string) => string,
): Promise<PageReadResult> {
  const partition = await partitionForIngest(args.source, args.accountId);
  const harv = harvesterFor(args.source);
  const navUrl = harv.urlForHarvest?.(args.url) ?? args.url;
  const sourceId = args.sourceId ?? harv.sourceIdFromUrl(navUrl) ?? "";

  const lease = await leaseWindow(args.source, {
    partition,
    reportActivity: args.reportActivity,
    signal: args.signal,
  });
  args.reportActivity?.({ phase: "harvesting" });
  try {
    return await untilAborted(
      readLeasedPage(lease.win, args, expression, { navUrl, sourceId }),
      args.signal,
    );
  } finally {
    lease.release();
  }
}

async function readLeasedPage(
  win: BrowserWindow,
  args: HarvestArgs,
  expression: (sourceId: string) => string,
  { navUrl, sourceId }: { navUrl: string; sourceId: string },
): Promise<PageReadResult> {
  const { challengeExpression } = harvesterFor(args.source);
  const challenged = (kind: PageChallenge): PageReadResult => {
    args.signal?.throwIfAborted();
    markAtRisk(args.source, kind, `item harvest met a ${kind}`);
    return { ok: false, reason: "challenged", sourceId };
  };

  try {
    const contents = win.webContents;
    const navOk = await navigateWithTimeout(
      win,
      navUrl,
      NAV_TIMEOUT_MS,
      args.signal,
    );
    if (!navOk) {
      log.warn("[pond refresh:window] navigate failed", {
        originalUrl: args.url,
        navUrl,
      });
      return { ok: false, reason: "navigate_failed", sourceId };
    }
    if (!(await waitPastInterstitial(win, 20_000))) {
      return { ok: false, reason: "timeout", sourceId };
    }

    if (looksLikeAuthWall(win.webContents.getURL())) {
      log.info(
        "[pond refresh:window] auth wall detected",
        win.webContents.getURL(),
      );
      return { ok: false, reason: "auth_required", sourceId };
    }

    if (
      challengeExpression &&
      !(await waitPastPageChallenge(
        contents,
        challengeExpression,
        CHALLENGE_TIMEOUT_MS,
      ))
    ) {
      return challenged("challenge");
    }

    /** An aborted harvest has given its window back, and must not run in whatever page it shows next. */
    args.signal?.throwIfAborted();
    const raw: unknown = await Promise.race([
      contents.executeJavaScript(expression(sourceId), true),
      sleep(HARVEST_TIMEOUT_MS).then(() => "__pond_harvest_timeout__"),
    ]);
    if (raw === "__pond_harvest_timeout__") {
      log.warn("[pond refresh:window] harvest timed out", {
        originalUrl: args.url,
        navUrl,
      });
      return { ok: false, reason: "timeout", sourceId };
    }
    if (raw === null && challengeExpression) {
      const kind = await readPageChallenge(contents, challengeExpression);
      if (kind) return challenged(kind);
    }
    const failure = HarvestFailureSchema.safeParse(raw);
    if (failure.success) {
      return {
        ok: false,
        reason: failure.data.__pondHarvestFailure,
        sourceId,
      };
    }
    return { ok: true, raw, sourceId };
  } catch (error) {
    if (!args.signal?.aborted) {
      log.warn("[pond refresh:window] unexpected error", args.url, error);
    }
    return { ok: false, reason: "harvest_failed", sourceId };
  }
}

export async function harvestUrl(args: HarvestArgs): Promise<HarvestResult> {
  const harv = harvesterFor(args.source);

  if (args.source === "reddit") {
    const navUrl = harv.urlForHarvest?.(args.url) ?? args.url;
    const sourceId = args.sourceId ?? harv.sourceIdFromUrl(navUrl) ?? "";
    if (sourceId) {
      const partition = await partitionForIngest(args.source, args.accountId);
      const { fetchRedditPostCapture } = await import("../harvest/reddit/api");
      const capture = await fetchRedditPostCapture(
        sourceId,
        partition,
        args.signal,
      );
      if (capture) {
        return { ok: true, sourceId, capture };
      }
    }
  }

  const page = await readHarvestPage(args, harv.buildExpression);
  if (!page.ok) return page;
  const { raw, sourceId } = page;
  let capture: Capture | null;
  try {
    capture = harv.adapt(isJsonValue(raw) ? raw : null, {
      source: args.source,
      url: args.url,
      sourceId,
    });
  } catch (error) {
    log.warn("[pond refresh:window] unexpected error", args.url, error);
    return { ok: false, reason: "harvest_failed", sourceId };
  }
  if (!capture) {
    const partition = await partitionForIngest(args.source, args.accountId);
    if (args.isSignedIn && !(await args.isSignedIn(args.source, partition))) {
      const label = sourceLabel(args.source);
      log.warn("[pond refresh:window] empty harvest while signed out", {
        source: args.source,
        url: args.url,
        fix: `Pond is not signed in to ${label}. Install the Pond browser extension in Chrome, Brave, Edge, or Arc, sign in to ${label} in that browser, then in Pond choose New → Sources → New Source → ${label} and retry the download.`,
      });
      return { ok: false, reason: "auth_required", sourceId };
    }
    return { ok: false, reason: "empty", sourceId };
  }
  return { ok: true, capture, sourceId };
}

export function harvestFailure(
  source: Source,
  reason: HarvestResult["reason"],
): AuthRequiredError | RateLimitedError | TerminalError | TransientError {
  switch (reason) {
    case "auth_required":
      return new AuthRequiredError(
        `Connect ${sourceLabel(source)} with the Pond extension`,
        source,
      );
    case "navigate_failed":
      return new TransientError("navigate failed");
    case "timeout":
      return new TransientError("scrape timeout");
    case "not_found":
      return new TerminalError("page not found or no longer exists");
    case "rate_limited":
      return new RateLimitedError(
        undefined,
        `${sourceLabel(source)} is rate limiting Pond`,
      );
    case "challenged":
      return new ChallengedError(
        `${sourceLabel(source)} blocked Pond with a bot check`,
      );
    /** The page answered but held nothing Pond could read, which is this Save's problem, not the Source's, so it retries without tripping the breaker. */
    case "empty":
      return new EmptyHarvestError("scrape returned no data");
    /** The read itself broke, which may be the Source, so it still counts toward the breaker. */
    default:
      return new TransientError("scrape returned no data");
  }
}
