import type { Source } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";
import { sourceLabel } from "@pond/schema/sources";
import { z } from "zod";
import { TerminalError } from "../../pipeline/extractors/errors";
import {
  parseProfileHtml,
  profileMatchForUrl,
} from "../../pipeline/extractors/sources/profile-page";
import type { ParsedProfile } from "../../pipeline/extractors/sources/profile-page";
import { fetchHtml } from "../../pipeline/extractors/sources/web-fetch";
import { renderPageHtml } from "../web-page-renderer";

type Request = (url: string, init: RequestInit) => Promise<Response>;

interface CaptureProfileDeps {
  fetchHtml?: typeof fetchHtml;
  renderPageHtml?: typeof renderPageHtml;
  request?: Request;
}

const GithubProfileSchema = z.object({
  login: z.string(),
  name: z.string().nullish(),
  bio: z.string().nullish(),
  avatar_url: z.url(),
  followers: z.number().finite().optional(),
  following: z.number().finite().optional(),
});

const BlueskyProfileSchema = z.object({
  handle: z.string(),
  displayName: z.string().optional(),
  description: z.string().optional(),
  avatar: z.url().optional(),
  followersCount: z.number().finite().optional(),
  followsCount: z.number().finite().optional(),
  postsCount: z.number().finite().optional(),
  verification: z.object({ verifiedStatus: z.string().optional() }).optional(),
});

function apiHeaders() {
  return {
    accept: "application/json",
    "user-agent": "Pond/1.0",
  };
}

async function readApiProfile(
  source: Source,
  handle: string,
  request: Request,
  signal?: AbortSignal,
): Promise<Partial<ParsedProfile> | null> {
  try {
    if (source === "github") {
      const response = await request(
        `https://api.github.com/users/${encodeURIComponent(handle)}`,
        { headers: apiHeaders(), signal },
      );
      if (!response.ok) return null;
      const profile = GithubProfileSchema.parse(await response.json());
      return {
        handle: profile.login,
        name: profile.name ?? undefined,
        description: profile.bio ?? undefined,
        avatarUrl: profile.avatar_url,
        followers: profile.followers,
        following: profile.following,
      };
    }
    if (source === "bluesky") {
      const response = await request(
        `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(handle)}`,
        { headers: apiHeaders(), signal },
      );
      if (!response.ok) return null;
      const profile = BlueskyProfileSchema.parse(await response.json());
      return {
        handle: profile.handle,
        name: profile.displayName,
        description: profile.description,
        avatarUrl: profile.avatar,
        followers: profile.followersCount,
        following: profile.followsCount,
        posts: profile.postsCount,
        verified:
          profile.verification?.verifiedStatus === "valid" ? true : undefined,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function canonicalProfileUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  url.hash = "";
  url.search = "";
  return url.href;
}

function buildCapture(
  rawUrl: string,
  source: Source,
  profile: ParsedProfile,
): Capture {
  const url = canonicalProfileUrl(rawUrl);
  const handle = profile.handle?.replace(/^@/, "");
  const name = profile.name?.trim() || undefined;
  const title = name ?? handle ?? profile.platform;
  const stats = {
    followers: profile.followers,
    following: profile.following,
    posts: profile.posts,
  };
  return {
    id: url,
    source,
    url,
    title,
    description: profile.description,
    author:
      name || handle || profile.avatarUrl
        ? {
            name,
            handle,
            avatarUrl: profile.avatarUrl,
            profileUrl: url,
            verified: profile.verified,
          }
        : undefined,
    /** Original media would replace the rendered identity card as the thumbnail; the avatar still downloads through fetch_avatar. */
    media: [],
    extras: {
      publisher: profile.platform,
      profile: stats,
    },
  };
}

/** Captures exact profile URLs through their public metadata without treating them as posts. */
export async function captureProfilePage(
  input: {
    url: string;
    source: Exclude<Source, "local" | "web">;
    signal?: AbortSignal;
  },
  deps: CaptureProfileDeps = {},
): Promise<Capture | null> {
  const match = profileMatchForUrl(input.url);
  if (!match) return null;
  const request = deps.request ?? fetch;
  const apiProfile = await readApiProfile(
    input.source,
    match.handle,
    request,
    input.signal,
  );

  let html: string | undefined;
  const readHtml = deps.fetchHtml ?? fetchHtml;
  const fetched = await readHtml(input.url, request);
  if (fetched?.kind === "page") html = fetched.html;
  if (!html) {
    const render = deps.renderPageHtml ?? renderPageHtml;
    const rendered = await render(input.url, input.signal);
    if (rendered.ok) html = rendered.html;
  }

  const parsed = html
    ? parseProfileHtml({
        url: input.url,
        html,
        source: input.source,
        fallbackHandle: match.handle,
      })
    : null;
  if (!parsed && !apiProfile) return null;
  const merged: ParsedProfile = {
    source: input.source,
    platform: parsed?.platform ?? sourceLabel(input.source),
    handle: apiProfile?.handle ?? parsed?.handle ?? match.handle,
    name: apiProfile?.name ?? parsed?.name,
    description: apiProfile?.description ?? parsed?.description,
    avatarUrl: apiProfile?.avatarUrl ?? parsed?.avatarUrl,
    followers: apiProfile?.followers ?? parsed?.followers,
    following: apiProfile?.following ?? parsed?.following,
    posts: apiProfile?.posts ?? parsed?.posts,
    verified: apiProfile?.verified ?? parsed?.verified,
  };
  return buildCapture(input.url, input.source, merged);
}

/** A strict profile URL must never fall through into a source's post harvester. */
export function requireProfileCapture(capture: Capture | null): Capture {
  if (!capture) throw new TerminalError("profile harvest returned no data");
  return capture;
}
