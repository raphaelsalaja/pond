import type { Source } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";
import { profileHandleFromUrl, sourceIdFromUrl } from "@pond/schema/sources";
import type { ReportDownloadActivity } from "@shared/download-activity";
import {
  EmptyHarvestError,
  TerminalError,
  TransientError,
} from "../../pipeline/extractors/errors";
import type { PublicFetch } from "../../pipeline/request-pace";
import { partitionForIngest } from "../../sync/accounts";
import { harvestFailure, harvestUrl } from "../harvest-window/harvest";
import type { HarvestArgs, HarvestResult } from "../harvest-window/harvest";
import type { GithubGet, GithubPageReader } from "./github/api";
import { fetchPinterestCapture, readPinterestCapture } from "./pinterest/api";
import type { PinterestCaptureResult, PinterestGet } from "./pinterest/api";
import type { captureProfilePage } from "./profile-capture";

interface CaptureArgs {
  url: string;
  source: Source;
  sourceId?: string;
  accountId?: string | null;
  reportActivity?: ReportDownloadActivity;
  isSignedIn?: (source: Source, partition: string) => Promise<boolean>;
  signal?: AbortSignal;
}

interface CaptureDeps {
  harvest?: (args: HarvestArgs) => Promise<HarvestResult>;
  request?: PublicFetch;
  anonymousGet?: PinterestGet;
  signedGet?: PinterestGet;
  githubGet?: GithubGet;
  readGithubPage?: GithubPageReader;
  captureProfile?: typeof captureProfilePage;
  partition?: string;
}

export async function captureFromSource(
  args: CaptureArgs,
  deps: CaptureDeps = {},
): Promise<Capture> {
  if (args.source === "web" || args.source === "local") {
    throw new TerminalError(
      `${args.source} does not harvest via captureFromSource`,
    );
  }

  if (profileHandleFromUrl(args.source, args.url)) {
    /** Cheerio stays out of startup until a profile actually needs HTML parsing. */
    const captureProfile =
      deps.captureProfile ??
      (await import("./profile-capture")).captureProfilePage;
    const capture = await captureProfile({
      url: args.url,
      source: args.source,
      signal: args.signal,
    });
    /** A strict profile URL must never fall through into a source's post harvester. */
    if (!capture)
      throw new EmptyHarvestError("profile harvest returned no data");
    return capture;
  }

  const harvest = deps.harvest ?? harvestUrl;

  if (args.source === "pinterest" && args.sourceId) {
    const recovered = await capturePinterestPin(args, deps, harvest);
    if (recovered) return recovered;
  }

  if (args.source === "arena" && args.sourceId) {
    const { fetchArenaCapture } = await import("./arena/api");
    const result = await fetchArenaCapture({
      sourceId: args.sourceId,
      signal: args.signal,
      request: deps.request,
    });
    if (result.ok) return result.capture;
    /** A Link block's Save URL is the page it links to; the page harvest reads the block. */
    const blockUrl = `https://www.are.na/block/${args.sourceId}`;
    const fallback = await harvest({ ...args, url: blockUrl });
    if (fallback.ok && fallback.capture) return fallback.capture;
    throw harvestFailure(args.source, fallback.reason);
  }

  if (args.source === "substack" && args.sourceId) {
    const { fetchSubstackCapture } = await import("./substack/api");
    const result = await fetchSubstackCapture({
      sourceId: args.sourceId,
      accountId: args.accountId ?? null,
      signal: args.signal,
    });
    if (result.ok) return result.capture;
  }

  if (args.source === "tumblr" && args.sourceId) {
    const { fetchTumblrCapture } = await import("./tumblr/api");
    const result = await fetchTumblrCapture({
      sourceId: args.sourceId,
      url: args.url,
      accountId: args.accountId ?? null,
      signal: args.signal,
    });
    if (result.ok) return result.capture;
  }

  if (args.source === "savee" && args.sourceId) {
    const { fetchSaveeCapture } = await import("./savee/api");
    const result = await fetchSaveeCapture({
      sourceId: args.sourceId,
      accountId: args.accountId ?? null,
      signal: args.signal,
    });
    if (result.ok) return result.capture;
  }

  if (args.source === "vimeo" && args.sourceId) {
    const { fetchVimeoCapture } = await import("./vimeo/api");
    const result = await fetchVimeoCapture({
      sourceId: args.sourceId,
      accountId: args.accountId ?? null,
      signal: args.signal,
    });
    if (result.ok) return result.capture;
    if (result.reason === "not_found") {
      throw new TerminalError("vimeo video is gone or blocked in your region");
    }
    throw new TransientError("vimeo api unavailable");
  }

  if (args.source === "bluesky" && args.sourceId) {
    const { fetchBlueskyCapture } = await import("./bluesky/api");
    const result = await fetchBlueskyCapture({
      sourceId: args.sourceId,
      url: args.url,
      signal: args.signal,
    });
    if (result.ok) return result.capture;
    if (result.reason === "not_found") {
      throw new TerminalError("bluesky post was deleted or hidden");
    }
  }

  if (args.source === "github") {
    const sourceId =
      args.sourceId ?? sourceIdFromUrl("github", args.url)?.toLowerCase();
    if (!sourceId) throw new TerminalError("not a github repository url");
    /** Cheerio's parser chain breaks the main startup budget when statically imported. */
    const { captureGithubRepo } = await import("./github/api");
    return captureGithubRepo(
      { ...args, sourceId },
      {
        githubGet: deps.githubGet,
        readPage: deps.readGithubPage,
        partition: deps.partition,
      },
    );
  }

  const result = await harvest(args);
  if (result.ok && result.capture) return result.capture;
  throw harvestFailure(args.source, result.reason);
}

/** Logged-out PinNotFound is not deletion; only a signed-in pin page that still says PinNotFound is terminal. */
async function capturePinterestPin(
  args: CaptureArgs,
  deps: CaptureDeps,
  harvest: (args: HarvestArgs) => Promise<HarvestResult>,
): Promise<Capture | null> {
  const sourceId = args.sourceId;
  if (!sourceId) return null;

  const { signal } = args;
  const anonymous = deps.anonymousGet
    ? await readPinterestCapture({ sourceId, get: deps.anonymousGet })
    : await fetchPinterestCapture({ sourceId, signal, request: deps.request });
  if (anonymous.ok && hasMedia(anonymous.capture)) return anonymous.capture;

  const partition =
    deps.partition ?? (await partitionForIngest("pinterest", args.accountId));
  const signedIn = args.isSignedIn
    ? await args.isSignedIn("pinterest", partition)
    : deps.signedGet !== undefined;

  let signed: PinterestCaptureResult | null = null;
  if (signedIn) {
    signed = deps.signedGet
      ? await readPinterestCapture({ sourceId, get: deps.signedGet })
      : await fetchPinterestCapture({ sourceId, partition, signal });
    if (signed.ok && hasMedia(signed.capture)) return signed.capture;
  }

  const result = await harvest(args);
  if (result.ok && result.capture && hasMedia(result.capture)) {
    return result.capture;
  }
  const readNothing =
    result.reason === "empty" || result.reason === "harvest_failed";
  if (
    signedIn &&
    signed?.ok === false &&
    signed.reason === "not_found" &&
    readNothing
  ) {
    throw new TerminalError("pinterest item no longer exists");
  }
  if (readNothing || result.reason === undefined) {
    throw new TransientError("pinterest harvest returned no data");
  }
  throw harvestFailure(args.source, result.reason);
}

function hasMedia(capture: Capture): boolean {
  return capture.media.length > 0;
}
