import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { pinterestSeedFromPin } from "./pinterest-seed";
import { seedFromRelay } from "./relay-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const PIN_ID = "1093741197553421337";

/**
 * A pin the way Pinterest's resource API returns it in a feed, such as
 * `UserHomefeedResource` or `BoardFeedResource`. Trimmed to the fields the
 * reader uses, plus a few it ignores.
 */
function resourcePin(id = PIN_ID): JsonObject {
  return {
    id,
    type: "pin",
    node_id: "UGluOjEwOTM3NDExOTc1NTM0MjEzMzc=",
    title: "Reading nook",
    grid_title: "Reading nook",
    description: "A window seat with built-in shelves",
    created_at: "Fri, 05 Dec 2026 09:30:00 +0000",
    dominant_color: "#cbb89d",
    link: "https://example.com/reading-nook",
    repin_count: 41,
    is_video: false,
    images: {
      "236x": {
        url: "https://i.pinimg.com/236x/aa/bb/cc/nook.jpg",
        width: 236,
        height: 354,
      },
      "736x": {
        url: "https://i.pinimg.com/736x/aa/bb/cc/nook.jpg",
        width: 736,
        height: 1104,
      },
      orig: {
        url: "https://i.pinimg.com/originals/aa/bb/cc/nook.png",
        width: 1200,
        height: 1800,
      },
    },
    videos: null,
    carousel_data: null,
    pinner: {
      id: "500000000000000001",
      username: "saver",
      full_name: "Someone Saving",
      image_medium_url: "https://i.pinimg.com/75x75_RS/saver.jpg",
    },
    native_creator: {
      id: "500000000000000002",
      username: "studio.alice",
      full_name: "Alice Studio",
      image_large_url: "https://i.pinimg.com/280x280_RS/alice.jpg",
    },
    board: {
      id: "600000000000000001",
      name: "Rooms",
      url: "/saver/rooms/",
    },
    aggregated_pin_data: {
      id: "700000000000000001",
      aggregated_stats: { saves: 1520, done: 0 },
      comment_count: 7,
    },
  };
}

/** The pin page's Relay payload: `data.v3GetPinQueryv2.data`. */
function relayVideoPin(): JsonObject {
  return {
    __typename: "Pin",
    id: "UGluOjEwOTM3NDExOTc1NTM0MjEzMzc=",
    entityId: PIN_ID,
    title: "Clay, slowly",
    description: "Throwing a bowl",
    createdAt: "Fri, 05 Dec 2026 09:30:00 +0000",
    isVideo: true,
    images_736x: {
      url: "https://i.pinimg.com/736x/dd/ee/ff/poster.jpg",
      width: 736,
      height: 1308,
    },
    videos: {
      video_list: {
        V_HLSV3_MOBILE: {
          url: "https://v1.pinimg.com/videos/mc/hls/clip.m3u8",
        },
        V_720P: { url: "https://v1.pinimg.com/videos/mc/720p/clip.mp4" },
      },
    },
    nativeCreator: { username: "clay.bo", fullName: "Bo Clay" },
  };
}

describe("pinterestSeedFromPin", () => {
  it("reads a feed pin's media, creator and counts", () => {
    const seed = pinterestSeedFromPin(resourcePin(), PIN_ID);
    const capture = seed?.rawJson.capture;

    expect(capture?.media).toEqual([
      {
        url: "https://i.pinimg.com/originals/aa/bb/cc/nook.png",
        type: "image",
        width: 736,
        height: 1104,
      },
    ]);
    expect(capture?.author).toEqual({
      name: "Alice Studio",
      handle: "studio.alice",
      avatarUrl: "https://i.pinimg.com/280x280_RS/alice.jpg",
      profileUrl: "https://www.pinterest.com/studio.alice/",
    });
    expect(capture?.metrics).toEqual({ comments: 7, saves: 1520, repins: 41 });
    expect(capture?.extras).toMatchObject({
      externalLink: "https://example.com/reading-nook",
      board: { url: "https://www.pinterest.com/saver/rooms/" },
    });
    expect(capture?.url).toBe(`https://www.pinterest.com/pin/${PIN_ID}/`);
    expect(seed?.title).toBe("Reading nook");
    expect(seed?.description).toBe("A window seat with built-in shelves");
    expect(seed?.author).toBe("Alice Studio");
    expect(seed?.mediaType).toBe("image");
    expect(seed?.publishedAt?.toISOString()).toBe("2026-12-05T09:30:00.000Z");
  });

  it("reads a pin page's Relay pin, keeping its video", () => {
    const seed = pinterestSeedFromPin(relayVideoPin(), PIN_ID);

    expect(seed?.rawJson.capture?.media).toEqual([
      {
        url: "https://v1.pinimg.com/videos/mc/720p/clip.mp4",
        type: "video",
        posterUrl: "https://i.pinimg.com/736x/dd/ee/ff/poster.jpg",
      },
    ]);
    expect(seed?.mediaType).toBe("video");
    expect(seed?.author).toBe("Bo Clay");
  });

  it("reads a carousel's slides", () => {
    const pin = resourcePin();
    pin.carousel_data = {
      carousel_slots: [
        { images: { "736x": { url: "https://i.pinimg.com/736x/one.jpg" } } },
        { images: { "736x": { url: "https://i.pinimg.com/736x/two.jpg" } } },
      ],
    };
    expect(pinterestSeedFromPin(pin, PIN_ID)?.rawJson.capture?.media).toEqual([
      { url: "https://i.pinimg.com/736x/one.jpg", type: "image" },
      { url: "https://i.pinimg.com/736x/two.jpg", type: "image" },
    ]);
  });

  it("reads nothing for another pin, a pin without media, or a non-object", () => {
    expect(pinterestSeedFromPin(resourcePin("42"), PIN_ID)).toBeNull();
    const bare = resourcePin();
    delete bare.images;
    expect(pinterestSeedFromPin(bare, PIN_ID)).toBeNull();
    expect(pinterestSeedFromPin(PIN_ID, PIN_ID)).toBeNull();
  });
});

describe("seedFromRelay for Pinterest", () => {
  it("seeds a relayed save with the pin the page received, fresh enough to skip harvest", () => {
    const relay = CaptureSeedSchema.parse({
      source: "pinterest",
      observedAt: NOW - 60_000,
      post: resourcePin(),
    });
    const seed = seedFromRelay(
      `https://www.pinterest.com/pin/${PIN_ID}/`,
      relay,
      NOW,
    );

    expect(seed?.rawJson.extractorId).toBe("pinterest-relay-seed");
    expect(seed?.rawJson.extractedAt).toBe(
      new Date(NOW - 60_000).toISOString(),
    );
    expect(seed?.mediaUrl).toBe(
      "https://i.pinimg.com/originals/aa/bb/cc/nook.png",
    );
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("drops a Seed for another pin, another Source, or one past freshness", () => {
    const url = `https://www.pinterest.com/pin/${PIN_ID}/`;
    expect(
      seedFromRelay(
        url,
        { source: "pinterest", observedAt: NOW, post: resourcePin("42") },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "threads", observedAt: NOW, post: resourcePin() },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        {
          source: "pinterest",
          observedAt: NOW - 2 * DAY_MS,
          post: resourcePin(),
        },
        NOW,
      ),
    ).toBeNull();
  });
});
