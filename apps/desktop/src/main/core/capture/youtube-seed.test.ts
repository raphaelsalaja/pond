import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { seedFromRelay } from "./relay-seed";
import { youtubeSeedFromPlayer } from "./youtube-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ID = "dQw4w9WgXcQ";
const WATCH = `https://www.youtube.com/watch?v=${ID}`;

/**
 * A video the way YouTube's player response holds it: `ytInitialPlayerResponse`
 * on a watch page, and the answer to `/youtubei/v1/player`. Trimmed to the two
 * parts the extension sends, plus a few fields the reader ignores.
 */
function details(id = ID): JsonObject {
  return {
    videoId: id,
    title: "Pond at dawn",
    lengthSeconds: "612",
    channelId: "UC123",
    shortDescription: "A slow look at the pond.\nFilmed at dawn.",
    viewCount: "40210",
    author: "Pond Maker",
    isLiveContent: false,
    thumbnail: {
      thumbnails: [
        {
          url: `https://i.ytimg.com/vi/${id}/default.jpg`,
          width: 120,
          height: 90,
        },
        {
          url: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
          width: 1920,
          height: 1080,
        },
        {
          url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          width: 480,
          height: 360,
        },
      ],
    },
  };
}

function player(id = ID): JsonObject {
  return {
    videoDetails: details(id),
    microformat: {
      playerMicroformatRenderer: {
        ownerProfileUrl: "http://www.youtube.com/@pondmaker",
        publishDate: "2026-12-06T04:00:00-08:00",
        thumbnail: {
          thumbnails: [
            {
              url: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
              width: 1280,
              height: 720,
            },
          ],
        },
      },
    },
  };
}

/** A Short: under three minutes, with the upright cover the Shorts player shows. */
function short(): JsonObject {
  const base = player();
  return {
    ...base,
    videoDetails: { ...details(), lengthSeconds: "42" },
    microformat: {
      playerMicroformatRenderer: {
        publishDate: "2026-12-06T04:00:00-08:00",
        thumbnail: {
          isOriginalAspectRatio: true,
          thumbnails: [
            {
              url: `https://i.ytimg.com/vi/${ID}/oardefault.jpg`,
              width: 1080,
              height: 1920,
            },
          ],
        },
      },
    },
  };
}

describe("youtubeSeedFromPlayer", () => {
  it("reads the video, its poster, channel, length and counts", () => {
    const seed = youtubeSeedFromPlayer(player(), ID);
    const capture = seed?.rawJson.capture;

    expect(capture?.url).toBe(WATCH);
    expect(capture?.media).toEqual([
      {
        url: WATCH,
        type: "video",
        posterUrl: `https://i.ytimg.com/vi/${ID}/maxresdefault.jpg`,
      },
    ]);
    expect(capture?.author).toEqual({
      name: "Pond Maker",
      profileUrl: "https://www.youtube.com/@pondmaker",
    });
    expect(capture?.description).toBe(
      "A slow look at the pond.\nFilmed at dawn.",
    );
    expect(capture?.metrics).toEqual({ views: 40_210 });
    expect(capture?.duration).toBe(612);
    expect(seed?.title).toBe("Pond at dawn");
    expect(seed?.author).toBe("Pond Maker");
    expect(seed?.mediaType).toBe("video");
    expect(seed?.publishedAt?.toISOString()).toBe("2026-12-06T12:00:00.000Z");
  });

  it("reads a Short with its upright cover", () => {
    const seed = youtubeSeedFromPlayer(short(), ID);

    expect(seed?.rawJson.capture?.media[0]?.posterUrl).toBe(
      `https://i.ytimg.com/vi/${ID}/oardefault.jpg`,
    );
  });

  it("leaves a possible Short without its upright cover to harvest", () => {
    const base = player();
    const brief = {
      ...base,
      videoDetails: {
        ...details(),
        lengthSeconds: "42",
      },
    };

    expect(youtubeSeedFromPlayer(brief, ID)).toBeNull();
  });

  it("reads nothing for another video", () => {
    expect(youtubeSeedFromPlayer(player("aaaaaaaaaaa"), ID)).toBeNull();
  });

  it("reads nothing without a poster, title, channel or length", () => {
    for (const field of ["thumbnail", "title", "author", "lengthSeconds"]) {
      const base = player();
      const partial = details();
      delete partial[field];
      expect(
        youtubeSeedFromPlayer({ ...base, videoDetails: partial }, ID),
      ).toBeNull();
    }
  });

  it("reads nothing from a malformed player response", () => {
    expect(youtubeSeedFromPlayer(ID, ID)).toBeNull();
    expect(youtubeSeedFromPlayer([player()], ID)).toBeNull();
    expect(
      youtubeSeedFromPlayer({ videoDetails: { videoId: ID, title: 7 } }, ID),
    ).toBeNull();
  });
});

describe("seedFromRelay for YouTube", () => {
  it("seeds a liked video with the player response the page held", () => {
    const relay = CaptureSeedSchema.parse({
      source: "youtube",
      observedAt: NOW - 60_000,
      post: player(),
    });
    const seed = seedFromRelay(WATCH, relay, NOW);

    expect(seed?.rawJson.extractorId).toBe("youtube-relay-seed");
    expect(seed?.rawJson.capture?.id).toBe(ID);
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("drops a Seed for another video, another Source, or one past freshness", () => {
    expect(
      seedFromRelay(
        WATCH,
        { source: "youtube", observedAt: NOW, post: player("aaaaaaaaaaa") },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        WATCH,
        { source: "tiktok", observedAt: NOW, post: player() },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        WATCH,
        { source: "youtube", observedAt: NOW - 2 * DAY_MS, post: player() },
        NOW,
      ),
    ).toBeNull();
  });
});
