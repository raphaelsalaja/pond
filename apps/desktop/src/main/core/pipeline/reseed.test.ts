import type { Capture, RawJson } from "@pond/schema/raw";
import { describe, expect, it } from "vitest";
import { reseedKeepingRicher } from "./reseed";

const HARVESTED_AT = "2026-12-01T12:00:00.000Z";
const LATER = "2026-12-02T12:00:00.000Z";
const EARLIER = "2026-11-30T12:00:00.000Z";

function images(...names: Array<string>): Capture["media"] {
  return names.map((name) => ({
    url: `https://pbs.twimg.com/media/${name}.jpg`,
    type: "image",
  }));
}

function raw(extractedAt: string, capture: Partial<Capture>): RawJson {
  return {
    extractorId: "twitter",
    extractedAt,
    capture: {
      id: "1",
      source: "twitter",
      url: "https://x.com/alice/status/1",
      media: [],
      ...capture,
    },
  };
}

function storedSave(rawJson: RawJson | null) {
  return {
    rawJson,
    title: "The whole post",
    description: "The whole post, in full",
    author: "Alice",
    mediaUrl: rawJson?.capture.media[0]?.url ?? null,
    mediaType: "image" as const,
    publishedAt: new Date("2026-11-01T00:00:00.000Z"),
    lang: "en",
  };
}

const rich = raw(HARVESTED_AT, {
  media: images("a", "b", "c", "d"),
  author: { name: "Alice", handle: "alice" },
  metrics: { likes: 10, views: 500 },
  card: { url: "https://example.com", title: "Example" },
  upstream: { url: "https://example.com", host: "example.com" },
});

describe("reseedKeepingRicher", () => {
  it("keeps the stored media, details and harvest time when the Seed has fewer media", () => {
    const current = storedSave(rich);
    const next = reseedKeepingRicher(current, {
      rawJson: raw(LATER, {
        media: images("a", "b", "x"),
        author: { handle: "alice", avatarUrl: "https://example.com/a.jpg" },
        metrics: { likes: 12, replies: 3 },
      }),
      title: "Trimmed",
      description: null,
      author: "@alice",
      mediaUrl: "https://pbs.twimg.com/media/x.jpg",
      mediaType: "image",
    });

    expect(next).toEqual({
      ...current,
      rawJson: raw(HARVESTED_AT, {
        ...rich.capture,
        author: {
          name: "Alice",
          handle: "alice",
          avatarUrl: "https://example.com/a.jpg",
        },
        metrics: { likes: 10, views: 500, replies: 3 },
      }),
    });
  });

  it("takes a newer Seed's media and keeps the stored details it lacks", () => {
    const media = images("e", "f", "g", "h");
    const next = reseedKeepingRicher(storedSave(rich), {
      rawJson: raw(LATER, { media, metrics: { likes: 12 } }),
      title: "Edited post",
      author: null,
      mediaUrl: media[0]?.url,
    });

    expect(next.rawJson).toEqual(
      raw(LATER, {
        ...rich.capture,
        media,
        metrics: { likes: 12, views: 500 },
      }),
    );
    expect(next).toMatchObject({
      title: "Edited post",
      description: "The whole post, in full",
      author: "Alice",
      mediaUrl: media[0]?.url,
    });
  });

  it("keeps the stored media over an older Seed with as many", () => {
    const next = reseedKeepingRicher(storedSave(rich), {
      rawJson: raw(EARLIER, { media: images("e", "f", "g", "h") }),
    });
    expect(next.rawJson).toEqual(rich);
  });

  it("takes a Seed with more media", () => {
    const media = images("a", "b", "c", "d", "e");
    const next = reseedKeepingRicher(storedSave(rich), {
      rawJson: raw(LATER, { media }),
    });
    expect(next.rawJson.capture.media).toEqual(media);
    expect(next.rawJson.extractedAt).toBe(LATER);
  });

  it("leaves a past download failure behind with the media it belongs to", () => {
    const exhausted = raw(HARVESTED_AT, {
      media: images("a"),
      extras: { mediaFetchExhausted: { at: HARVESTED_AT, urls: ["a"] } },
    });
    const next = reseedKeepingRicher(storedSave(exhausted), {
      rawJson: raw(LATER, { media: images("b") }),
    });
    expect(next.rawJson.capture.extras).toBeUndefined();
  });

  it("uses the Seed as it is when the Save has no Capture", () => {
    const seed = { rawJson: raw(LATER, {}), title: null };
    expect(reseedKeepingRicher(storedSave(null), seed)).toBe(seed);
  });
});
