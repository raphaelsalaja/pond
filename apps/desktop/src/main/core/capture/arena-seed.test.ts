import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { arenaSeedFromBlock } from "./arena-seed";
import { seedFromRelay } from "./relay-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const BLOCK_URL = "https://www.are.na/block/2824521";
const IMAGE =
  "https://d2w9rnfcy7mm78.cloudfront.net/2824521/original_b395a961.png";

/**
 * An Image block the way Are.na's v2 API returns it, from `/v2/blocks/:id`,
 * a channel's contents, and the response to connecting a block to a channel.
 * Trimmed to the fields the reader uses, plus a few it ignores.
 */
function imageBlock(overrides: JsonObject = {}): JsonObject {
  return {
    id: 2_824_521,
    title: "Studio window",
    generated_title: "studio-window.png",
    description: "Late light on the desk.",
    content: "",
    content_html: "",
    created_at: "2026-11-30T09:12:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    state: "Available",
    visibility: "public",
    comment_count: 2,
    class: "Image",
    base_class: "Block",
    source: null,
    image: {
      filename: "studio-window.png",
      content_type: "image/png",
      updated_at: "2026-11-30T09:12:00.000Z",
      thumb: {
        url: "https://d2w9rnfcy7mm78.cloudfront.net/2824521/thumb_b395a961.png",
      },
      square: {
        url: "https://d2w9rnfcy7mm78.cloudfront.net/2824521/square_b395a961.png",
      },
      display: {
        url: "https://d2w9rnfcy7mm78.cloudfront.net/2824521/display_b395a961.png",
      },
      large: {
        url: "https://d2w9rnfcy7mm78.cloudfront.net/2824521/large_b395a961.png",
      },
      original: { url: IMAGE, file_size: 812_000, width: 1600, height: 1200 },
    },
    user: {
      id: 1001,
      slug: "ada",
      username: "Ada",
      full_name: "Ada",
      avatar: "https://avatars.are.na/ada.png",
      avatar_image: {
        thumb: "https://avatars.are.na/ada-thumb.png",
        display: "https://avatars.are.na/ada-display.png",
      },
      base_class: "User",
      class: "User",
    },
    connections: [],
    ...overrides,
  };
}

function relaySeed(post: JsonValue, observedAt = NOW) {
  return { source: "arena" as const, observedAt, post };
}

describe("arenaSeedFromBlock", () => {
  it("reads an Image block's image, title, author and date without a harvest", () => {
    const seed = arenaSeedFromBlock(imageBlock(), "2824521");

    expect(seed).toMatchObject({
      title: "Studio window",
      description: "Late light on the desk.",
      author: "Ada",
      mediaUrl: IMAGE,
      mediaType: "image",
      publishedAt: new Date("2026-11-30T09:12:00.000Z"),
    });
    expect(seed?.rawJson.capture).toMatchObject({
      id: "2824521",
      source: "arena",
      url: BLOCK_URL,
      media: [{ url: IMAGE, type: "image", width: 1600, height: 1200 }],
      author: {
        name: "Ada",
        handle: "ada",
        profileUrl: "https://www.are.na/ada",
        avatarUrl: "https://avatars.are.na/ada-thumb.png",
      },
      metrics: { comments: 2 },
      extras: { blockClass: "Image" },
    });
  });

  it("reads a Text block's text", () => {
    const seed = arenaSeedFromBlock(
      imageBlock({
        class: "Text",
        title: "",
        description: "",
        content: "Notes on the studio.",
        image: null,
      }),
      "2824521",
    );

    expect(seed).toMatchObject({
      description: "Notes on the studio.",
      mediaUrl: null,
      mediaType: null,
    });
  });

  it("leaves a Link block to the harvest, which reads the page it links to", () => {
    const link = imageBlock({
      class: "Link",
      source: { url: "https://en.wikipedia.org/wiki/Community_Memory" },
    });

    expect(arenaSeedFromBlock(link, "2824521")).toBeNull();
  });

  it("reads a block for another id, an empty block, or junk as nothing", () => {
    expect(arenaSeedFromBlock(imageBlock(), "999")).toBeNull();
    expect(
      arenaSeedFromBlock(
        imageBlock({
          title: "",
          generated_title: "",
          description: "",
          image: null,
        }),
        "2824521",
      ),
    ).toBeNull();
    for (const junk of [
      null,
      "block",
      42,
      [],
      {},
      { id: { nested: true } },
      imageBlock({ image: "nope", user: 7, channels: "x" }),
    ]) {
      expect(() => arenaSeedFromBlock(junk, "2824521")).not.toThrow();
    }
    expect(arenaSeedFromBlock({}, "2824521")).toBeNull();
  });
});

describe("seedFromRelay for Are.na", () => {
  it("accepts the Seed the extension sends and stamps it as a fresh relay harvest", () => {
    const parsed = CaptureSeedSchema.parse(relaySeed(imageBlock()));

    const seed = seedFromRelay(BLOCK_URL, parsed, NOW);

    expect(seed?.mediaUrl).toBe(IMAGE);
    expect(seed?.rawJson.extractorId).toBe("arena-relay-seed");
    expect(seed?.rawJson.extractedAt).toBe(new Date(NOW).toISOString());
    expect(seed && isFreshHarvest(seed.rawJson, NOW)).toBe(true);
  });

  it("drops a Seed for another block, another Source, or one past the freshness window", () => {
    const seed = CaptureSeedSchema.parse(relaySeed(imageBlock()));

    expect(seedFromRelay("https://www.are.na/block/1", seed, NOW)).toBeNull();
    expect(
      seedFromRelay("https://x.com/ada/status/2824521", seed, NOW),
    ).toBeNull();
    expect(
      seedFromRelay(
        BLOCK_URL,
        CaptureSeedSchema.parse(relaySeed(imageBlock(), NOW - 60 * DAY_MS)),
        NOW,
      ),
    ).toBeNull();
  });
});
