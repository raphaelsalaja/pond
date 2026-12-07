import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { instagramSeedFromNode } from "./instagram-seed";
import { seedFromRelay } from "./relay-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A carousel the way Instagram's web API returns it: the `media` of a
 * `xdt_api__v1__feed__timeline__connection` edge, and each item of
 * `xdt_api__v1__media__shortcode__web_info` on a post page. Trimmed to the
 * fields the reader uses, plus a few it ignores.
 */
function carousel(code = "DRkq3xYjX9a"): JsonObject {
  return {
    pk: "3771234567890123456",
    id: "3771234567890123456_1234567",
    code,
    media_type: 8,
    product_type: "carousel_container",
    taken_at: 1_796_558_400,
    like_count: 812,
    comment_count: 14,
    caption: {
      pk: "17900000000000000",
      text: "Studio light, late afternoon\nShot on film",
      created_at: 1_796_558_400,
    },
    user: {
      pk: "1234567",
      username: "studio.alice",
      full_name: "Alice Studio",
      profile_pic_url: "https://scontent.cdninstagram.com/v/t51.2885-19/a.jpg",
      is_verified: true,
    },
    owner: { pk: "1234567", username: "studio.alice" },
    image_versions2: {
      candidates: [
        {
          url: "https://scontent.cdninstagram.com/v/cover-640.jpg",
          width: 640,
          height: 800,
        },
      ],
    },
    carousel_media_count: 2,
    carousel_media: [
      {
        id: "3771234567890000001_1234567",
        pk: "3771234567890000001",
        media_type: 1,
        accessibility_caption: "A desk by a window",
        image_versions2: {
          candidates: [
            {
              url: "https://scontent.cdninstagram.com/v/one-640.jpg",
              width: 640,
              height: 800,
            },
            {
              url: "https://scontent.cdninstagram.com/v/one-1080.jpg",
              width: 1080,
              height: 1350,
            },
          ],
        },
      },
      {
        id: "3771234567890000002_1234567",
        pk: "3771234567890000002",
        media_type: 2,
        video_duration: 7.4,
        video_versions: [
          {
            type: 101,
            url: "https://scontent.cdninstagram.com/o1/v/two.mp4",
            width: 720,
            height: 900,
          },
        ],
        image_versions2: {
          candidates: [
            {
              url: "https://scontent.cdninstagram.com/v/two-poster.jpg",
              width: 720,
              height: 900,
            },
          ],
        },
      },
    ],
  };
}

describe("instagramSeedFromNode", () => {
  it("reads the post's media, author and caption", () => {
    const seed = instagramSeedFromNode(carousel(), "DRkq3xYjX9a");
    const capture = seed?.rawJson.capture;

    expect(capture?.media).toEqual([
      {
        url: "https://scontent.cdninstagram.com/v/one-1080.jpg",
        type: "image",
      },
      {
        url: "https://scontent.cdninstagram.com/o1/v/two.mp4",
        type: "video",
        posterUrl: "https://scontent.cdninstagram.com/v/two-poster.jpg",
      },
    ]);
    expect(capture?.author).toMatchObject({
      handle: "studio.alice",
      name: "Alice Studio",
      verified: true,
    });
    expect(capture?.metrics).toEqual({ likes: 812, comments: 14 });
    expect(seed?.title).toBe("Studio light, late afternoon");
    expect(seed?.mediaUrl).toBe(
      "https://scontent.cdninstagram.com/v/one-1080.jpg",
    );
    expect(seed?.publishedAt?.toISOString()).toBe("2026-12-06T12:00:00.000Z");
  });

  it("reads nothing for another post", () => {
    expect(instagramSeedFromNode(carousel(), "OtherCode01")).toBeNull();
  });

  it("reads nothing from a node without media or author", () => {
    const bare = carousel();
    delete bare.image_versions2;
    delete bare.carousel_media;
    expect(instagramSeedFromNode(bare, "DRkq3xYjX9a")).toBeNull();
    const anonymous = carousel();
    delete anonymous.user;
    delete anonymous.owner;
    expect(instagramSeedFromNode(anonymous, "DRkq3xYjX9a")).toBeNull();
    expect(instagramSeedFromNode("DRkq3xYjX9a", "DRkq3xYjX9a")).toBeNull();
  });
});

describe("seedFromRelay for Instagram", () => {
  it("seeds a relayed save with the post the page received, fresh enough to skip harvest", () => {
    const relay = CaptureSeedSchema.parse({
      source: "instagram",
      observedAt: NOW - 60_000,
      post: carousel(),
    });
    const seed = seedFromRelay(
      "https://www.instagram.com/p/DRkq3xYjX9a/",
      relay,
      NOW,
    );

    expect(seed?.rawJson.extractorId).toBe("instagram-relay-seed");
    expect(seed?.rawJson.extractedAt).toBe(
      new Date(NOW - 60_000).toISOString(),
    );
    expect(seed?.rawJson.capture?.media).toHaveLength(2);
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("drops a Seed for another post, another Source, or one past freshness", () => {
    const url = "https://www.instagram.com/reel/DRkq3xYjX9a/";
    expect(
      seedFromRelay(
        url,
        { source: "instagram", observedAt: NOW, post: carousel("Other01") },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "threads", observedAt: NOW, post: carousel() },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "instagram", observedAt: NOW - 2 * DAY_MS, post: carousel() },
        NOW,
      ),
    ).toBeNull();
  });
});
