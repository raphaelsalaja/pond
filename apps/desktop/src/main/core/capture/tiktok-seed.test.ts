import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { seedFromRelay } from "./relay-seed";
import { tiktokSeedFromItem } from "./tiktok-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ID = "7441234567890123456";

/**
 * A video the way TikTok's web API returns it: an entry of `itemList` from
 * `/api/recommend/item_list/` and `/api/favorite/item_list/`, and the
 * `itemInfo.itemStruct` of `/api/item/detail/`. Trimmed to the fields the
 * reader uses, plus a few it ignores.
 */
function video(id = ID): JsonObject {
  return {
    id,
    desc: "Morning light on the pond #nature\nfilmed at dawn",
    createTime: 1_796_558_400,
    author: {
      id: "6812345678901234567",
      uniqueId: "pond.maker",
      nickname: "Pond Maker",
      avatarThumb: "https://p16-sign.tiktokcdn-us.com/avatar~100x100.jpeg",
      verified: true,
      secUid: "MS4wLjABAAAA",
    },
    video: {
      id,
      height: 1024,
      width: 576,
      duration: 21,
      ratio: "540p",
      cover: "https://p16-sign.tiktokcdn-us.com/cover~tplv.jpeg",
      originCover: "https://p16-sign.tiktokcdn-us.com/origin~tplv.jpeg",
      dynamicCover: "https://p16-sign.tiktokcdn-us.com/dynamic~tplv.webp",
      playAddr: "https://v16-webapp-prime.tiktok.com/video/play.mp4",
      downloadAddr: "https://v16-webapp-prime.tiktok.com/video/download.mp4",
      format: "mp4",
    },
    music: { id: "7441", title: "original sound - pond.maker" },
    stats: {
      diggCount: 1520,
      commentCount: 31,
      shareCount: 12,
      playCount: 40_210,
      collectCount: 88,
    },
    statsV2: { diggCount: "1520", collectCount: "88" },
    isAd: false,
  };
}

/** A photo post: `imagePost` beside a `video` that only holds its cover and music. */
function photos(): JsonObject {
  return {
    ...video(),
    desc: "Three frames",
    video: {
      cover: "https://p16-sign.tiktokcdn-us.com/photo-cover.jpeg",
      playAddr: "https://v16-webapp-prime.tiktok.com/music.mp3",
      duration: 0,
    },
    imagePost: {
      images: [1, 2, 3].map((n) => ({
        imageURL: {
          urlList: [
            `https://p16-sign.tiktokcdn-us.com/photo-${n}.jpeg`,
            `https://p19-sign.tiktokcdn-us.com/photo-${n}.jpeg`,
          ],
        },
        imageWidth: 1080,
        imageHeight: 1440,
      })),
    },
  };
}

describe("tiktokSeedFromItem", () => {
  it("reads the video, its poster, author and counts", () => {
    const seed = tiktokSeedFromItem(video(), ID);
    const capture = seed?.rawJson.capture;

    expect(capture?.url).toBe(`https://www.tiktok.com/@pond.maker/video/${ID}`);
    expect(capture?.media).toEqual([
      {
        url: "https://v16-webapp-prime.tiktok.com/video/download.mp4",
        type: "video",
        posterUrl: "https://p16-sign.tiktokcdn-us.com/cover~tplv.jpeg",
      },
    ]);
    expect(capture?.author).toMatchObject({
      handle: "pond.maker",
      name: "Pond Maker",
      verified: true,
    });
    expect(capture?.metrics).toMatchObject({ likes: 1520, comments: 31 });
    expect(capture?.duration).toBe(21);
    expect(seed?.title).toBe("Morning light on the pond #nature");
    expect(seed?.mediaType).toBe("video");
    expect(seed?.publishedAt?.toISOString()).toBe("2026-12-06T12:00:00.000Z");
  });

  it("reads every image of a photo post", () => {
    const seed = tiktokSeedFromItem(photos(), ID);

    expect(seed?.rawJson.capture?.url).toBe(
      `https://www.tiktok.com/@pond.maker/photo/${ID}`,
    );
    expect(seed?.rawJson.capture?.media).toEqual([
      { url: "https://p16-sign.tiktokcdn-us.com/photo-1.jpeg", type: "image" },
      { url: "https://p16-sign.tiktokcdn-us.com/photo-2.jpeg", type: "image" },
      { url: "https://p16-sign.tiktokcdn-us.com/photo-3.jpeg", type: "image" },
    ]);
    expect(seed?.mediaType).toBe("image");
  });

  it("reads nothing for another post", () => {
    expect(tiktokSeedFromItem(video("7449999999999999999"), ID)).toBeNull();
  });

  it("reads nothing from an item without media or author", () => {
    const bare = video();
    delete bare.video;
    expect(tiktokSeedFromItem(bare, ID)).toBeNull();
    const anonymous = video();
    delete anonymous.author;
    expect(tiktokSeedFromItem(anonymous, ID)).toBeNull();
    expect(tiktokSeedFromItem(ID, ID)).toBeNull();
  });
});

describe("seedFromRelay for TikTok", () => {
  it("seeds a relayed save with the post the page received, fresh enough to skip harvest", () => {
    const relay = CaptureSeedSchema.parse({
      source: "tiktok",
      observedAt: NOW - 60_000,
      post: video(),
    });
    const seed = seedFromRelay(
      `https://www.tiktok.com/@pond.maker/video/${ID}`,
      relay,
      NOW,
    );

    expect(seed?.rawJson.extractorId).toBe("tiktok-relay-seed");
    expect(seed?.rawJson.extractedAt).toBe(
      new Date(NOW - 60_000).toISOString(),
    );
    expect(seed?.rawJson.capture?.media).toHaveLength(1);
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("seeds a save at the bare address the hook falls back to", () => {
    const seed = seedFromRelay(
      `https://www.tiktok.com/video/${ID}`,
      { source: "tiktok", observedAt: NOW, post: video() },
      NOW,
    );

    expect(seed?.rawJson.capture?.id).toBe(ID);
  });

  it("drops a Seed for another post, another Source, or one past freshness", () => {
    const url = `https://www.tiktok.com/@pond.maker/video/${ID}`;
    expect(
      seedFromRelay(
        url,
        {
          source: "tiktok",
          observedAt: NOW,
          post: video("7449999999999999999"),
        },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "threads", observedAt: NOW, post: video() },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "tiktok", observedAt: NOW - 2 * DAY_MS, post: video() },
        NOW,
      ),
    ).toBeNull();
  });
});
