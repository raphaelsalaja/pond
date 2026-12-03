import type { Source } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";
import { profileHandleFromUrl, sourceLabel } from "@pond/schema/sources";
import { z } from "zod";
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

/** Meta serves a contentless shell to browser user agents and public profile metadata to non-browser agents. */
const METADATA_USER_AGENT_SOURCES: ReadonlySet<Source> = new Set([
  "instagram",
  "threads",
]);
const POND_USER_AGENT = "Pond/1.0";

function apiHeaders() {
  return {
    accept: "application/json",
    "user-agent": POND_USER_AGENT,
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

function canonicalProfileUrl(
  source: Source,
  rawUrl: string,
  handle: string,
): string {
  const url = new URL(rawUrl);
  url.hash = "";
  url.search = "";

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length > 0) {
    const root = new URL(url.href);
    const trailing = url.pathname.endsWith("/") ? "/" : "";
    root.pathname =
      segments.length > 1
        ? `/${segments.slice(0, -1).join("/")}${trailing}`
        : "/";
    if (profileHandleFromUrl(source, root.href) === handle) return root.href;
  }
  return url.href;
}

function metadataUserAgent(source: Source): string | undefined {
  return METADATA_USER_AGENT_SOURCES.has(source) ? POND_USER_AGENT : undefined;
}

function hasIdentityEvidence(profile: Partial<ParsedProfile> | null): boolean {
  if (!profile) return false;
  if (profile.name || profile.avatarUrl) return true;
  return (
    profile.followers !== undefined ||
    profile.following !== undefined ||
    profile.posts !== undefined ||
    profile.verified !== undefined
  );
}

function buildCapture(
  profileUrl: string,
  source: Source,
  profile: ParsedProfile,
): Capture {
  const handle = profile.handle?.replace(/^@/, "");
  const name = profile.name?.trim() || undefined;
  const title = name ?? handle ?? profile.platform;
  const stats = {
    followers: profile.followers,
    following: profile.following,
    posts: profile.posts,
  };
  return {
    id: profileUrl,
    source,
    url: profileUrl,
    title,
    description: profile.description,
    author:
      name || handle || profile.avatarUrl
        ? {
            name,
            handle,
            avatarUrl: profile.avatarUrl,
            profileUrl,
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

  const profileUrl = canonicalProfileUrl(input.source, input.url, match.handle);
  /** A login wall carries its own title and image, which must not become the profile's identity. */
  const parsePage = (page: { html: string; finalUrl?: string }) =>
    profileHandleFromUrl(input.source, page.finalUrl ?? profileUrl)
      ? parseProfileHtml({
          url: profileUrl,
          html: page.html,
          source: input.source,
          fallbackHandle: match.handle,
        })
      : null;

  const readHtml = deps.fetchHtml ?? fetchHtml;
  const fetched = await readHtml(profileUrl, request, {
    userAgent: metadataUserAgent(input.source),
  });
  let parsed = fetched?.kind === "page" ? parsePage(fetched) : null;

  if (!hasIdentityEvidence(parsed) && !hasIdentityEvidence(apiProfile)) {
    const render = deps.renderPageHtml ?? renderPageHtml;
    const rendered = await render(profileUrl, input.signal);
    if (rendered.ok) {
      parsed = parsePage(rendered) ?? parsed;
    }
  }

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
  if (!hasIdentityEvidence(merged)) return null;
  return buildCapture(profileUrl, input.source, merged);
}
