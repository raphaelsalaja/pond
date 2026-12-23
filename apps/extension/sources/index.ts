import { SOURCES } from "@pond/schema/source-ids";
import { sourceIdFromUrl } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import { MatchPattern } from "wxt/utils/match-patterns";
import { matches as arena } from "./arena/matches";
import { matches as behance } from "./behance/matches";
import { matches as bluesky } from "./bluesky/matches";
import { matches as cosmos } from "./cosmos/matches";
import { matches as dribbble } from "./dribbble/matches";
import { matches as facebook } from "./facebook/matches";
import { matches as github } from "./github/matches";
import { matches as instagram } from "./instagram/matches";
import { matches as linkedin } from "./linkedin/matches";
import { matches as marked } from "./marked/matches";
import { matches as pinterest } from "./pinterest/matches";
import { matches as reddit } from "./reddit/matches";
import { matches as savee } from "./savee/matches";
import { matches as substack } from "./substack/matches";
import { matches as threads } from "./threads/matches";
import { matches as tiktok } from "./tiktok/matches";
import { matches as tumblr } from "./tumblr/matches";
import { matches as twitter } from "./twitter/matches";
import { matches as unsplash } from "./unsplash/matches";
import { matches as vimeo } from "./vimeo/matches";
import { matches as youtube } from "./youtube/matches";

interface HookSource {
  matches: ReadonlyArray<string>;
  /** Triggers that record a like or upvote rather than an explicit save. */
  likes: ReadonlyArray<string>;
  item: string;
}

export const HOOK_SOURCES = {
  twitter: { matches: twitter, likes: ["twitter:like"], item: "Post" },
  instagram: { matches: instagram, likes: ["instagram:like"], item: "Post" },
  pinterest: { matches: pinterest, likes: [], item: "Pin" },
  arena: { matches: arena, likes: [], item: "Block" },
  cosmos: { matches: cosmos, likes: [], item: "Element" },
  tiktok: { matches: tiktok, likes: ["tiktok:like"], item: "Video" },
  youtube: { matches: youtube, likes: ["youtube:like"], item: "Video" },
  reddit: { matches: reddit, likes: ["reddit:upvote"], item: "Post" },
  threads: { matches: threads, likes: ["threads:like"], item: "Post" },
  github: { matches: github, likes: [], item: "Repository" },
  substack: { matches: substack, likes: ["substack:like"], item: "Post" },
  tumblr: { matches: tumblr, likes: [], item: "Post" },
  savee: { matches: savee, likes: [], item: "Item" },
  behance: { matches: behance, likes: [], item: "Project" },
  vimeo: { matches: vimeo, likes: [], item: "Video" },
  dribbble: { matches: dribbble, likes: [], item: "Shot" },
  unsplash: { matches: unsplash, likes: [], item: "Photo" },
  bluesky: { matches: bluesky, likes: [], item: "Post" },
  marked: { matches: marked, likes: [], item: "Ref" },
  linkedin: { matches: linkedin, likes: [], item: "Post" },
  facebook: { matches: facebook, likes: [], item: "Post" },
  mymind: { matches: [], likes: [], item: "Card" },
} as const satisfies Record<ExternalSource, HookSource>;

export const HOOK_SOURCE_IDS: ReadonlyArray<ExternalSource> = SOURCES.filter(
  (source): source is ExternalSource =>
    source !== "web" &&
    source !== "local" &&
    HOOK_SOURCES[source].matches.length > 0,
);

export const HOOK_MATCHES: Array<string> = HOOK_SOURCE_IDS.flatMap((source) => [
  ...HOOK_SOURCES[source].matches,
]);

export function isLikeTrigger(
  source: ExternalSource,
  trigger: string,
): boolean {
  const likes: ReadonlyArray<string> = HOOK_SOURCES[source].likes;
  return likes.includes(trigger);
}

export function hookSourceForUrl(url: string): ExternalSource | null {
  return (
    HOOK_SOURCE_IDS.find((source) =>
      HOOK_SOURCES[source].matches.some((pattern) =>
        new MatchPattern(pattern).includes(url),
      ),
    ) ?? null
  );
}

/** The source when the URL is one item Pond can harvest, not a feed or profile. */
export function harvestSourceForUrl(url: string): ExternalSource | null {
  const source = hookSourceForUrl(url);
  return source && sourceIdFromUrl(source, url) ? source : null;
}
