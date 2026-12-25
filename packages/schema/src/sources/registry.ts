import type { RateProfile, SourceDescriptor, SourceSyncConfig } from "./types";

export const DEFAULT_RATE_PROFILE: RateProfile = {
  minDelayMs: 1500,
  jitterFraction: 0.4,
  maxPerWindow: 60,
  windowMs: 60_000,
  firstSyncSlowdown: 2,
  maxPerHour: 240,
  maxPerDay: 1500,
};

/** First-level paths GitHub keeps for itself, so `github.com/settings/profile` never reads as a repo. */
const GITHUB_RESERVED =
  "about|apps|codespaces|collections|contact|customer-stories|dashboard|enterprise|events|explore|features|issues|login|logout|marketplace|new|notifications|orgs|organizations|pricing|pulls|readme|search|security|settings|signup|site|sponsors|stars|team|topics|trending|watching";

/** Matches a repo root only; deeper links like issues or files stay plain web saves. */
export const GITHUB_REPO_PATTERN = new RegExp(
  `^https?://(?:www\\.)?github\\.com/(?!(?:${GITHUB_RESERVED})/)([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]+?)(?:\\.git)?/?(?:[?#].*)?$`,
  "i",
);

const END = "/?(?:[?#].*)?$";
const tabsEnd = (tabs: string) => `(?:/(?:${tabs}))?${END}`;
const INSTAGRAM_RESERVED =
  "about|accounts|developer|direct|emails|explore|legal|p|privacy|reels?|settings|stories|terms|tv";
const INSTAGRAM_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?instagram\\.com/(?!(?:${INSTAGRAM_RESERVED})(?:[/?#]|$))(?<profile>[A-Za-z0-9._]{1,30})${tabsEnd("reels|tagged")}`,
  "i",
);
export const INSTAGRAM_POST_PATTERN =
  /^https?:\/\/(?:www\.)?instagram\.com\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/i;

const TWITTER_RESERVED =
  "about|compose|download|explore|hashtag|home|i|jobs|login|logout|messages|notifications|privacy|search|settings|signup|tos";
const TWITTER_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?(?:x|twitter)\\.com/(?!(?:${TWITTER_RESERVED})(?:[/?#]|$))(?<profile>[A-Za-z0-9_]{1,15})${tabsEnd("highlights|with_replies|media")}`,
  "i",
);
const THREADS_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?threads\\.(?:net|com)/@(?<profile>[A-Za-z0-9._]{1,30})${tabsEnd("replies|media|reposts")}`,
  "i",
);
const YOUTUBE_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.|m\\.)?youtube\\.com/@(?<profile>[A-Za-z0-9._-]{2,100})${tabsEnd("featured|videos|shorts|streams|releases|courses|shows|podcasts|playlists|playables|posts|community|store|channels|about")}`,
  "i",
);
const PINTEREST_RESERVED =
  "billboard|business|careers|create|explore|help|ideas|pin|search|settings|today";
const PINTEREST_PROFILE_PATTERN = new RegExp(
  `^https?://(?:[a-z]+\\.)?pinterest\\.[a-z.]+/(?!(?:${PINTEREST_RESERVED})(?:[/?#]|$))(?<profile>[A-Za-z0-9_]{1,30})${tabsEnd("_created|_saved")}`,
  "i",
);
const ARENA_RESERVED =
  "about|api|blog|channel|channels|explore|faq|glossary|help|login|premium|privacy|register|search|settings|sign-up|terms";
const ARENA_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?are\\.na/(?!(?:${ARENA_RESERVED})(?:[/?#]|$))(?<profile>[a-z0-9-]{2,50})${END}`,
  "i",
);
const GITHUB_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?github\\.com/(?!(?:${GITHUB_RESERVED})(?:[/?#]|$))(?<profile>[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))${END}`,
  "i",
);
const TUMBLR_RESERVED =
  "about|blog|dashboard|explore|help|login|logout|messages|notifications|register|search|settings|support|tagged";
const TUMBLR_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?tumblr\\.com/(?!(?:${TUMBLR_RESERVED})(?:[/?#]|$))(?<profile>[a-z0-9-]{2,32})${tabsEnd("likes")}`,
  "i",
);
const TUMBLR_BLOG_VIEW_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?tumblr\\.com/blog/view/(?<profile>[a-z0-9-]{2,32})${tabsEnd("likes")}`,
  "i",
);
const TUMBLR_SUBDOMAIN_PROFILE_PATTERN = new RegExp(
  `^https?://(?!www\\.)(?<profile>[a-z0-9-]{2,32})\\.tumblr\\.com${tabsEnd("likes|archive")}`,
  "i",
);
const DRIBBBLE_RESERVED =
  "about|careers|contact|designers|explore|help|jobs|pro|search|shots|signin|signup|stories|tags|teams";
const DRIBBBLE_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?dribbble\\.com/(?!(?:${DRIBBBLE_RESERVED})(?:[/?#]|$))(?<profile>[A-Za-z0-9_-]{1,40})${tabsEnd("shots|collections|tags|followers|following|about")}`,
  "i",
);
const BLUESKY_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?bsky\\.app/profile/(?<profile>[a-z0-9][a-z0-9.-]{1,253})${tabsEnd("followers|follows")}`,
  "i",
);
const COSMOS_RESERVED =
  "about|activity|clusters|discover|e|explore|feed|following|followers|help|home|legal|library|likes|login|notifications|onboarding|pricing|privacy|search|settings|sign-in|signin|signup|support|terms";
const COSMOS_PROFILE_PATTERN = new RegExp(
  `^https?://(?:www\\.)?cosmos\\.so/(?!(?:${COSMOS_RESERVED})(?:[/?#]|$))(?<profile>[A-Za-z0-9_-]{2,40})${tabsEnd("collections")}`,
  "i",
);

const NO_SYNC: SourceSyncConfig = {
  strategy: "none",
  rate: DEFAULT_RATE_PROFILE,
};

/** The web Source is many sites, and Pond limits each one on its own, so only the hourly budget holds it back. */
const WEB_SYNC: SourceSyncConfig = {
  ...NO_SYNC,
  rate: {
    ...DEFAULT_RATE_PROFILE,
    maxPerDay: DEFAULT_RATE_PROFILE.maxPerHour * 24,
  },
};

export const SOURCE_DESCRIPTORS = [
  {
    id: "twitter",
    label: "Twitter",
    /** GraphQL harvests link the best mp4; scrape fallbacks need yt-dlp. */
    downloads: {
      images: true,
      multiple: true,
      video: { path: "direct-or-yt-dlp", extras: [] },
    },
    hosts: ["x.com", "twitter.com"],
    urlPatterns: [
      TWITTER_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/i,
      /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/web\/status\/(\d+)/i,
    ],
    sync: {
      strategy: "cursor",
      rate: { minDelayMs: 3000, maxPerHour: 150, maxPerDay: 1000 },
    },
  },
  {
    id: "instagram",
    label: "Instagram",
    /** API harvests link CDN files; the rest need yt-dlp. */
    downloads: {
      images: true,
      multiple: true,
      video: { path: "direct-or-yt-dlp", extras: [] },
    },
    hosts: ["instagram.com"],
    urlPatterns: [INSTAGRAM_PROFILE_PATTERN, INSTAGRAM_POST_PATTERN],
    /** Saved-feed API is cursor-paginated; IG rate-limits aggressively, so pace it slower. */
    sync: {
      strategy: "cursor",
      rate: {
        minDelayMs: 2500,
        maxPerWindow: 30,
        maxPerHour: 120,
        maxPerDay: 600,
      },
    },
  },
  {
    id: "pinterest",
    label: "Pinterest",
    /** Pins link their mp4, and yt-dlp never runs for Pinterest. */
    downloads: { images: true, multiple: false, video: { path: "direct" } },
    hosts: ["pinterest.com", "pin.it"],
    urlPatterns: [
      PINTEREST_PROFILE_PATTERN,
      /^https?:\/\/(?:[a-z]+\.)?pinterest\.[a-z.]+\/pin\/(\d+)/i,
      /^https?:\/\/pin\.it\/([A-Za-z0-9]+)/i,
    ],
    sync: { strategy: "scroll" },
  },
  {
    id: "arena",
    label: "Are.na",
    /** Embedded videos download from the upstream link, which can be YouTube. */
    downloads: {
      images: true,
      multiple: false,
      video: {
        path: "direct-or-yt-dlp",
        extras: ["chapters", "subtitles", "sponsorblock"],
      },
    },
    hosts: ["are.na"],
    urlPatterns: [
      ARENA_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.)?are\.na\/block\/(\d+)/i,
      /^https?:\/\/(?:www\.)?are\.na\/[^/]+\/[^/]+-(\d+)/i,
    ],
    /** Are.na's API allows 30 signed-out requests a minute. */
    sync: { strategy: "cursor", rate: { minDelayMs: 2000, maxPerWindow: 30 } },
  },
  {
    id: "cosmos",
    label: "Cosmos",
    /** Embedded videos download from the upstream link, which can be YouTube. */
    downloads: {
      images: true,
      multiple: false,
      video: {
        path: "direct-or-yt-dlp",
        extras: ["chapters", "subtitles", "sponsorblock"],
      },
    },
    hosts: ["cosmos.so"],
    urlPatterns: [
      COSMOS_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.)?cosmos\.so\/e\/([A-Za-z0-9_-]+)/i,
      /^https?:\/\/(?:www\.)?cosmos\.so\/(.+?)\/?$/i,
    ],
    sync: { strategy: "cursor" },
  },
  {
    id: "tiktok",
    label: "TikTok",
    downloads: {
      images: true,
      multiple: true,
      video: { path: "yt-dlp", extras: ["subtitles"] },
    },
    hosts: ["tiktok.com"],
    urlPatterns: [
      /^https?:\/\/(?:[a-z]+\.)?tiktok\.com\/[^/]+\/(?:video|photo)\/(\d+)/i,
      /^https?:\/\/(?:[a-z]+\.)?tiktok\.com\/(?:video|photo)\/(\d+)/i,
      /^https?:\/\/(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9]+/i,
    ],
    sync: { strategy: "scroll" },
  },
  {
    id: "youtube",
    label: "YouTube",
    /** The thumbnail arrives as a poster, not an image. SponsorBlock only covers YouTube. */
    downloads: {
      images: false,
      multiple: false,
      video: {
        path: "yt-dlp",
        extras: ["chapters", "subtitles", "sponsorblock"],
      },
    },
    hosts: ["youtube.com", "youtu.be"],
    urlPatterns: [
      YOUTUBE_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.|m\.)?youtube\.com\/watch\?[^#]*v=([A-Za-z0-9_-]+)/i,
      /^https?:\/\/(?:www\.|m\.)?youtube\.com\/shorts\/([A-Za-z0-9_-]+)/i,
      /^https?:\/\/youtu\.be\/([A-Za-z0-9_-]+)/i,
    ],
    sync: { strategy: "scroll" },
  },
  {
    id: "reddit",
    label: "Reddit",
    /** Hosted videos link a fallback mp4; embeds and HLS-only posts need yt-dlp. */
    downloads: {
      images: true,
      multiple: true,
      video: { path: "direct-or-yt-dlp", extras: [] },
    },
    hosts: ["reddit.com", "redd.it"],
    urlPatterns: [
      /^https?:\/\/(?:[a-z]+\.)?reddit\.com\/r\/[^/]+\/comments\/([a-z0-9]+)/i,
      /^https?:\/\/(?:[a-z]+\.)?reddit\.com\/comments\/([a-z0-9]+)/i,
      /^https?:\/\/redd\.it\/([a-z0-9]+)/i,
    ],
    sync: { strategy: "cursor" },
  },
  {
    id: "threads",
    label: "Threads",
    /** yt-dlp has no Threads extractor, so videos come from the captured links. */
    downloads: { images: true, multiple: true, video: { path: "direct" } },
    hosts: ["threads.net", "threads.com"],
    urlPatterns: [
      THREADS_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.)?threads\.(?:net|com)\/@[^/]+\/post\/([A-Za-z0-9_-]+)/i,
      /^https?:\/\/(?:www\.)?threads\.(?:net|com)\/t\/([A-Za-z0-9_-]+)/i,
    ],
    sync: { strategy: "scroll" },
  },
  {
    id: "github",
    label: "GitHub",
    downloads: { images: true, multiple: false },
    hosts: ["github.com"],
    urlPatterns: [GITHUB_PROFILE_PATTERN, GITHUB_REPO_PATTERN],
    /** Unauthenticated API calls share 60 an hour per IP, so stars sync slower than the default. */
    sync: {
      strategy: "cursor",
      rate: { minDelayMs: 2000, maxPerWindow: 30, maxPerHour: 120 },
    },
  },
  {
    id: "substack",
    label: "Substack",
    downloads: { images: true, multiple: false },
    hosts: ["substack.com"],
    /** A post on its publication's subdomain keys by that address; reader links only carry the numeric id. */
    urlPatterns: [
      /^https?:\/\/((?!www\.|open\.)[a-z0-9-]+\.substack\.com\/p\/[A-Za-z0-9_-]+)/i,
      /^https?:\/\/(?:www\.)?substack\.com\/(?:@[^/]+|home\/post)\/(p-\d+)/i,
    ],
    sync: { strategy: "cursor" },
  },
  {
    id: "tumblr",
    label: "Tumblr",
    downloads: { images: true, multiple: true, video: { path: "direct" } },
    hosts: ["tumblr.com"],
    /** Post ids are global, so the blog in the path only matters when fetching the post. */
    urlPatterns: [
      TUMBLR_BLOG_VIEW_PROFILE_PATTERN,
      TUMBLR_PROFILE_PATTERN,
      TUMBLR_SUBDOMAIN_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.)?tumblr\.com\/(?:blog\/view\/)?[a-z0-9-]+\/(\d{6,20})(?:[/?#]|$)/i,
      /^https?:\/\/(?!www\.)[a-z0-9-]+\.tumblr\.com\/(?:post|image)\/(\d{6,20})(?:[/?#]|$)/i,
    ],
    sync: { strategy: "cursor" },
  },
  {
    id: "savee",
    label: "Savee",
    downloads: { images: true, multiple: false, video: { path: "direct" } },
    hosts: ["savee.com", "savee.it"],
    urlPatterns: [
      /^https?:\/\/(?:www\.)?savee\.(?:com|it)\/i\/([A-Za-z0-9_-]+)\/?(?:[?#]|$)/i,
    ],
    /** GraphQL allows 600 calls a minute and HTML pages only 200, so sync stays on GraphQL. */
    sync: { strategy: "cursor" },
  },
  {
    id: "behance",
    label: "Behance",
    /** The harvest reads project images only. */
    downloads: { images: true, multiple: true },
    hosts: ["behance.net", "be.net"],
    urlPatterns: [/^https?:\/\/(?:www\.)?(?:behance|be)\.net\/gallery\/(\d+)/i],
    /** gallery-dl paces Behance at two to four seconds a request; match its caution. */
    sync: { strategy: "cursor", rate: { minDelayMs: 2500, maxPerWindow: 24 } },
  },
  {
    id: "vimeo",
    label: "Vimeo",
    /** The thumbnail arrives as a poster, not an image. */
    downloads: {
      images: false,
      multiple: false,
      video: { path: "yt-dlp", extras: ["chapters", "subtitles"] },
    },
    hosts: ["vimeo.com"],
    /** A vanity URL like `vimeo.com/staff/player` carries no id and stays a web save. */
    urlPatterns: [
      /^https?:\/\/(?:(?:www|player)\.)?vimeo\.com\/(?:video\/|videos\/|channels\/[^/?#]+\/|groups\/[^/?#]+\/videos\/|(?:album|showcase)\/\d+\/video\/|[^/?#]+\/review\/)?(\d{5,12})(?:\/[0-9a-f]{10})?(?:[/?#]|$)/i,
    ],
    sync: { strategy: "cursor" },
  },
  {
    id: "dribbble",
    label: "Dribbble",
    downloads: { images: true, multiple: true, video: { path: "direct" } },
    hosts: ["dribbble.com", "drbl.in"],
    /** `drbl.in` short links carry no shot id until they redirect, so they match the host but not a pattern. */
    urlPatterns: [
      DRIBBBLE_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.)?dribbble\.com\/shots\/(\d+)(?=[-/?#]|$)/i,
    ],
    sync: { strategy: "cursor" },
  },
  {
    id: "unsplash",
    label: "Unsplash",
    downloads: { images: true, multiple: false },
    hosts: ["unsplash.com"],
    /** The id is the last 11 characters of the slug, and may itself contain `-` or `_`. */
    urlPatterns: [
      /^https?:\/\/(?:www\.)?unsplash\.com\/(?:photos|illustrations)\/(?:[^/?#]*-)?([A-Za-z0-9_-]{11})(?=[/?#]|$)/i,
    ],
    sync: { strategy: "cursor" },
  },
  {
    id: "bluesky",
    label: "Bluesky",
    /** Videos are HLS playlists, so yt-dlp downloads them from the post link. */
    downloads: {
      images: true,
      multiple: true,
      video: { path: "yt-dlp", extras: [] },
    },
    hosts: ["bsky.app"],
    /** Keys by the post's rkey: a handle URL carries no DID, and TIDs embed a microsecond clock. */
    urlPatterns: [
      BLUESKY_PROFILE_PATTERN,
      /^https?:\/\/(?:www\.)?bsky\.app\/profile\/[^/?#]+\/post\/([2-7a-z]{13})(?=[/?#]|$)/i,
    ],
    connect: "handle",
    sync: { strategy: "cursor" },
  },
  {
    id: "marked",
    label: "Marked",
    downloads: { images: true, multiple: true, video: { path: "direct" } },
    hosts: ["marked.dev"],
    urlPatterns: [
      /^https?:\/\/(?:www\.)?marked\.dev\/ref\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=[/?#]|$)/i,
    ],
    /** One `listLibraryRefs` call returns the whole library, so there is no page order to stop early on. */
    sync: { strategy: "full" },
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    /** Videos and documents keep only their cover image. */
    downloads: { images: true, multiple: true },
    hosts: ["linkedin.com"],
    /** Keys by the numeric id, which reads the same in a feed URN and in a `/posts/` slug. */
    urlPatterns: [
      /^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/feed\/update\/urn(?::|%3A)li(?::|%3A)(?:activity|ugcPost|share)(?::|%3A)(\d{10,25})(?=[/?#]|$)/i,
      /^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/posts\/[^/?#]*?-(?:activity|ugcPost|share)-(\d{10,25})(?=[-/?#]|$)/i,
    ],
    /** LinkedIn restricts accounts that page quickly, so sync runs slower than Instagram. */
    sync: {
      strategy: "cursor",
      rate: {
        minDelayMs: 4000,
        maxPerWindow: 15,
        maxPerHour: 90,
        maxPerDay: 400,
      },
    },
  },
  {
    id: "facebook",
    label: "Facebook",
    /** Post pages link their mp4 when they carry one; the rest need yt-dlp. */
    downloads: {
      images: true,
      multiple: true,
      video: { path: "direct-or-yt-dlp", extras: [] },
    },
    hosts: ["facebook.com", "fb.watch"],
    /** An id is numeric or an opaque `pfbid`. Share and `fb.watch` links only carry a code until they redirect. */
    urlPatterns: [
      /^https?:\/\/(?:[a-z0-9-]+\.)?facebook\.com\/(?:groups\/[^/?#]+\/(?:posts|permalink)|[^/?#]+\/(?:posts|videos|photos))\/(?:[^/?#]+\/){0,2}?(pfbid[A-Za-z0-9]+|\d{5,25})\/?(?=[?#]|$)/i,
      /^https?:\/\/(?:[a-z0-9-]+\.)?facebook\.com\/(?:photo(?:\.php)?|permalink\.php|story\.php|watch(?:\/live)?|video\.php)\/?\?(?:[^#]*&)?(?:fbid|story_fbid|v)=(pfbid[A-Za-z0-9]+|\d{5,25})(?=[&#]|$)/i,
      /^https?:\/\/(?:[a-z0-9-]+\.)?facebook\.com\/reel\/(\d{5,25})(?=[/?#]|$)/i,
      /^https?:\/\/(?:[a-z0-9-]+\.)?facebook\.com\/share\/(?:[prv]\/)?([A-Za-z0-9_-]{6,})(?=[/?#]|$)/i,
      /^https?:\/\/(?:www\.)?fb\.watch\/([A-Za-z0-9_-]{6,})(?=[/?#]|$)/i,
    ],
    /** Facebook locks accounts that page quickly, so sync runs as slowly as LinkedIn's. */
    sync: {
      strategy: "cursor",
      rate: {
        minDelayMs: 4000,
        maxPerWindow: 15,
        maxPerHour: 90,
        maxPerDay: 400,
      },
    },
  },
  {
    id: "mymind",
    label: "mymind",
    /** Imports become Saves of their original Source or local Saves, so no Save keeps mymind. */
    downloads: { images: false, multiple: false },
    hosts: ["mymind.com"],
    /** Imported cards keep their original content source. */
    urlPatterns: [],
    connect: "api-key",
    /** Read the complete date window. The stream has no order or cursor guarantee. */
    sync: { strategy: "full" },
  },
] as const satisfies ReadonlyArray<SourceDescriptor>;

export type ExternalSource = (typeof SOURCE_DESCRIPTORS)[number]["id"];

export const EXTERNAL_SOURCE_IDS: ReadonlyArray<ExternalSource> =
  SOURCE_DESCRIPTORS.map((d) => d.id);

function keepsDownloads({ downloads }: SourceDescriptor): boolean {
  return (
    downloads.images || downloads.multiple || downloads.video !== undefined
  );
}

/** Sources whose Saves hold files a download setting governs, so each has a download settings page. */
export const DOWNLOAD_SOURCE_IDS: ReadonlyArray<ExternalSource> =
  SOURCE_DESCRIPTORS.flatMap((d) => (keepsDownloads(d) ? [d.id] : []));

const BY_ID = new Map<string, SourceDescriptor>(
  SOURCE_DESCRIPTORS.map((d) => [d.id, d]),
);

export function descriptorFor(id: ExternalSource): SourceDescriptor {
  const descriptor = BY_ID.get(id);
  if (!descriptor) throw new Error(`no source descriptor for "${id}"`);
  return descriptor;
}

export function syncConfigFor(id: string): SourceSyncConfig {
  const descriptor = BY_ID.get(id);
  const override = descriptor?.sync;
  if (!override) return id === "web" ? WEB_SYNC : NO_SYNC;
  return {
    strategy: override.strategy ?? NO_SYNC.strategy,
    rate: { ...DEFAULT_RATE_PROFILE, ...override.rate },
  };
}
