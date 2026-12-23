import { sourceIdFromUrl } from "@pond/schema/sources";
import { captureFromSource } from "../../../refresh/harvest/capture";
import { TerminalError } from "../errors";
import type { Capture, ExtractInput, Extractor } from "../types";
import { FACEBOOK_PATTERNS } from "../url-patterns";

/** First-level paths that are Facebook's own pages, not someone's username. */
const RESERVED =
  /^(?:checkpoint|events|friends|gaming|groups|help|home|login|marketplace|me|messages|notifications|pages|people|photo|reel|saved|settings|share|stories|watch|.*\.php)$/i;

export class FacebookPostExtractor implements Extractor {
  readonly id = "facebook-post";
  readonly source = "facebook" as const;
  readonly validUrl = FACEBOOK_PATTERNS;
  readonly cookieDomain = ".facebook.com";
  /** `/me` redirects to your own profile, whose address holds your username, or your id when you have none. */
  readonly probeExpression = `(() => {
        try {
          const id = new URLSearchParams(location.search).get('id') || '';
          if (location.pathname === '/profile.php' && /^\\d+$/.test(id)) return id;
          const own = location.pathname.match(/^\\/([A-Za-z0-9.]{5,60})\\/?$/);
          if (own && !/\\.php$/.test(own[1])) return own[1];
          return (document.cookie.match(/(?:^|;\\s*)c_user=(\\d+)/) || [])[1] || '';
        } catch { return ''; }
      })()`;

  /** Facebook sets `c_user`, your account id, only while you're signed in. */
  authCookies(name: string, value?: string): boolean {
    return name === "c_user" && (value === undefined || value.length > 0);
  }

  handleFromPath(segments: Array<string>): string | null {
    const [handle] = segments;
    if (segments.length !== 1 || !handle || RESERVED.test(handle)) return null;
    return /^[A-Za-z0-9.]{5,60}$/.test(handle) ? handle : null;
  }

  readonly tests = [
    {
      url: "https://www.facebook.com/janedoe/posts/1234567890123456",
      id: "1234567890123456",
      profile: { url: "https://www.facebook.com/jane.doe", handle: "jane.doe" },
    },
    {
      url: "https://www.facebook.com/janedoe/posts/a-new-poster/1234567890123456/",
      id: "1234567890123456",
    },
    {
      url: "https://www.facebook.com/janedoe/posts/pfbid02ExampleAbC?__cft__[0]=AZX",
      id: "pfbid02ExampleAbC",
    },
    {
      url: "https://www.facebook.com/groups/typography/permalink/2345678901234567/",
      id: "2345678901234567",
    },
    {
      url: "https://m.facebook.com/story.php?story_fbid=3456789012345678&id=100001",
      id: "3456789012345678",
    },
    {
      url: "https://www.facebook.com/photo/?fbid=4567890123456789&set=a.100",
      id: "4567890123456789",
    },
    {
      url: "https://www.facebook.com/janedoe/photos/a.100/4567890123456789/?type=3",
      id: "4567890123456789",
    },
    {
      url: "https://www.facebook.com/watch/?v=5678901234567890",
      id: "5678901234567890",
    },
    {
      url: "https://www.facebook.com/reel/6789012345678901",
      id: "6789012345678901",
    },
    { url: "https://www.facebook.com/share/p/1AbCdEfGhI/", id: "1AbCdEfGhI" },
    { url: "https://fb.watch/aBcDeFgHiJ/", id: "aBcDeFgHiJ" },
  ];

  suitable(url: URL): boolean {
    return this.validUrl.some((rx) => rx.test(url.href));
  }

  async extract(input: ExtractInput): Promise<Capture> {
    const sourceId = sourceIdFromUrl("facebook", input.url.href);
    if (!sourceId) throw new TerminalError("could not parse facebook post");
    return captureFromSource({
      url: input.url.href,
      source: "facebook",
      sourceId,
    });
  }
}
