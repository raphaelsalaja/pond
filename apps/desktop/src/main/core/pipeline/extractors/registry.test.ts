import { SOURCES } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import {
  DEFAULT_RATE_PROFILE,
  EXTERNAL_SOURCE_IDS,
  syncConfigFor,
} from "@pond/schema/sources";
import { describe, expect, it } from "vitest";
import {
  classifyUrlToSource,
  EXTRACTOR_LIST,
  extractorFor,
  resolveExtractor,
} from ".";
import { sourceIdFromUrl } from "../url";
import { classifyUrl } from "./classify";

const PROFILE_ROUTES: Array<[string, Source, string]> = [
  ["https://www.instagram.com/nasa/", "instagram", "profile:nasa"],
  ["https://x.com/vercel", "twitter", "profile:vercel"],
  ["https://www.threads.net/@zuck", "threads", "profile:zuck"],
  ["https://www.youtube.com/@YouTube", "youtube", "profile:youtube"],
  ["https://www.pinterest.com/pinterest/", "pinterest", "profile:pinterest"],
  ["https://www.are.na/uma-roy", "arena", "profile:uma-roy"],
  ["https://github.com/raphaelsalaja", "github", "profile:raphaelsalaja"],
  ["https://www.tumblr.com/staff", "tumblr", "profile:staff"],
  ["https://cosmos.so/raphaelsalaja", "cosmos", "profile:raphaelsalaja"],
  ["https://dribbble.com/ramotion", "dribbble", "profile:ramotion"],
  ["https://bsky.app/profile/vercel.com", "bluesky", "profile:vercel.com"],
];

const PROFILE_TAB_ROUTES: Array<[string, Source, string]> = [
  ["https://www.instagram.com/nasa/reels/", "instagram", "profile:nasa"],
  ["https://www.instagram.com/nasa/tagged/", "instagram", "profile:nasa"],
  ["https://x.com/vercel/media", "twitter", "profile:vercel"],
  ["https://x.com/vercel/with_replies", "twitter", "profile:vercel"],
  ["https://x.com/vercel/highlights", "twitter", "profile:vercel"],
  ["https://www.threads.net/@zuck/replies", "threads", "profile:zuck"],
  ["https://www.threads.net/@zuck/media", "threads", "profile:zuck"],
  ["https://www.threads.net/@zuck/reposts", "threads", "profile:zuck"],
  ["https://www.youtube.com/@YouTube/featured", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/videos", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/shorts", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/streams", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/podcasts", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/playlists", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/community", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/channels", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/posts", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/releases", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/courses", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/shows", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/store", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/playables", "youtube", "profile:youtube"],
  ["https://www.youtube.com/@YouTube/about", "youtube", "profile:youtube"],
  [
    "https://www.pinterest.com/pinterest/_created/",
    "pinterest",
    "profile:pinterest",
  ],
  [
    "https://www.pinterest.com/pinterest/_saved/",
    "pinterest",
    "profile:pinterest",
  ],
  ["https://www.tumblr.com/staff/likes", "tumblr", "profile:staff"],
  ["https://staff.tumblr.com/archive", "tumblr", "profile:staff"],
  ["https://www.tumblr.com/blog/view/staff/likes", "tumblr", "profile:staff"],
  ["https://cosmos.so/design/collections", "cosmos", "profile:design"],
  ["https://dribbble.com/ramotion/shots", "dribbble", "profile:ramotion"],
  ["https://dribbble.com/ramotion/collections", "dribbble", "profile:ramotion"],
  ["https://dribbble.com/ramotion/tags", "dribbble", "profile:ramotion"],
  ["https://dribbble.com/ramotion/followers", "dribbble", "profile:ramotion"],
  ["https://dribbble.com/ramotion/following", "dribbble", "profile:ramotion"],
  ["https://dribbble.com/ramotion/about", "dribbble", "profile:ramotion"],
  [
    "https://bsky.app/profile/vercel.com/followers",
    "bluesky",
    "profile:vercel.com",
  ],
  [
    "https://bsky.app/profile/vercel.com/follows",
    "bluesky",
    "profile:vercel.com",
  ],
];

const CONTENT_ROUTES: Array<[string, Source, string]> = [
  ["https://x.com/vercel/status/123456", "twitter", "123456"],
  ["https://www.instagram.com/reel/ABC123/", "instagram", "ABC123"],
  ["https://www.threads.net/@zuck/post/ABC123", "threads", "ABC123"],
  [
    "https://bsky.app/profile/vercel.com/post/3kabc234def56",
    "bluesky",
    "3kabc234def56",
  ],
  ["https://www.tumblr.com/staff/123456789", "tumblr", "123456789"],
  ["https://www.are.na/uma-roy/example-channel-123", "arena", "123"],
  ["https://cosmos.so/design/typography", "cosmos", "design/typography"],
  ["https://github.com/raphaelsalaja/pond", "github", "raphaelsalaja/pond"],
];

describe("extractor registry", () => {
  it("has exactly one extractor per capture source", () => {
    const sources = EXTERNAL_SOURCE_IDS.filter((id) => id !== "mymind");
    expect(EXTRACTOR_LIST).toHaveLength(sources.length);
    for (const id of sources) {
      expect(extractorFor(id)?.source).toBe(id);
    }
  });

  it("imports mymind cards without a page extractor", () => {
    expect(extractorFor("mymind")).toBeNull();
    expect(resolveExtractor("https://access.mymind.com/").source).toBe("web");
    expect(sourceIdFromUrl("mymind", "https://access.mymind.com/")).toBeNull();
  });

  it("has no extractor for local", () => {
    expect(extractorFor("local")).toBeNull();
  });

  it("uses unique extractor ids", () => {
    const ids = EXTRACTOR_LIST.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each([...PROFILE_ROUTES, ...PROFILE_TAB_ROUTES])(
    "routes profile %s to %s",
    (url, source, sourceId) => {
      expect(resolveExtractor(url).source).toBe(source);
      expect(sourceIdFromUrl(source, url)).toBe(sourceId);
    },
  );

  it("keeps nested posts and content out of broadened profile routing", () => {
    for (const [url, source, sourceId] of CONTENT_ROUTES) {
      expect(sourceIdFromUrl(source, url)).toBe(sourceId);
    }
  });

  it("keeps non-profile paths out of profile routing", () => {
    for (const url of [
      "https://github.com/search?q=react",
      "https://x.com/search?q=pond",
      "https://www.instagram.com/explore?igsh=abc",
      "https://www.tumblr.com/staff/ask",
      "https://www.instagram.com/nasa/foobar/",
      "https://x.com/vercel/foobar",
      "https://x.com/hashtag/media",
      "https://www.threads.net/@zuck/foobar",
      "https://www.youtube.com/@YouTube/foobar",
      "https://dribbble.com/ramotion/foobar",
      "https://bsky.app/profile/vercel.com/foobar",
    ]) {
      expect(resolveExtractor(url).source).toBe("web");
      expect(classifyUrl(url)).toBe("web");
    }
    expect(classifyUrl("not a url")).toBeNull();
    expect(classifyUrl("file:///tmp/photo.png")).toBeNull();
    expect(
      sourceIdFromUrl("github", "https://github.com/search?q=react"),
    ).toBeNull();
    expect(
      sourceIdFromUrl(
        "github",
        "https://github.com/raphaelsalaja?tab=repositories",
      ),
    ).toBe("profile:raphaelsalaja");
  });
});

describe("sync config totality", () => {
  for (const source of SOURCES) {
    it(`resolves a valid sync config for ${source}`, () => {
      const cfg = syncConfigFor(source);
      expect(["cursor", "scroll", "full", "none"]).toContain(cfg.strategy);
      expect(cfg.rate.minDelayMs).toBeGreaterThan(0);
      expect(cfg.rate.jitterFraction).toBeGreaterThanOrEqual(0);
      expect(cfg.rate.jitterFraction).toBeLessThanOrEqual(1);
      expect(cfg.rate.maxPerWindow).toBeGreaterThan(0);
      expect(cfg.rate.windowMs).toBeGreaterThan(0);
      expect(cfg.rate.firstSyncSlowdown).toBeGreaterThanOrEqual(1);
      expect(cfg.rate.maxPerHour).toBeGreaterThan(cfg.rate.maxPerWindow);
      expect(cfg.rate.maxPerDay).toBeGreaterThan(cfg.rate.maxPerHour);
    });
  }

  it("paces the sources that block accounts harder than the default", () => {
    for (const source of [
      "twitter",
      "instagram",
      "linkedin",
      "facebook",
    ] as const) {
      const rate = syncConfigFor(source).rate;
      expect(rate.maxPerHour).toBeLessThan(DEFAULT_RATE_PROFILE.maxPerHour);
      expect(rate.maxPerDay).toBeLessThan(DEFAULT_RATE_PROFILE.maxPerDay);
    }
  });

  it("treats web and local as non-syncing", () => {
    expect(syncConfigFor("web").strategy).toBe("none");
    expect(syncConfigFor("local").strategy).toBe("none");
  });
});

for (const extractor of EXTRACTOR_LIST) {
  describe(`extractor: ${extractor.id}`, () => {
    const tests = extractor.tests ?? [];

    it("declares at least one embedded test", () => {
      expect(tests.length).toBeGreaterThan(0);
    });

    for (const sample of tests) {
      it(`routes ${sample.url}`, () => {
        expect(extractor.suitable(new URL(sample.url))).toBe(true);
        expect(resolveExtractor(sample.url).id).toBe(extractor.id);
        expect(classifyUrl(sample.url)).toBe(
          classifyUrlToSource(sample.url).source,
        );
      });

      if (sample.id !== undefined) {
        it(`parses source id from ${sample.url}`, () => {
          expect(sourceIdFromUrl(extractor.source, sample.url)).toBe(sample.id);
        });
      }

      if (sample.profile) {
        const { url, handle } = sample.profile;
        it(`parses handle from ${url}`, () => {
          const segments = new URL(url).pathname.split("/").filter(Boolean);
          expect(extractor.handleFromPath?.(segments)).toBe(handle);
        });
      }
    }
  });
}
