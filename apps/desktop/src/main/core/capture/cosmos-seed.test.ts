import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { cosmosSeedFromTile } from "./cosmos-seed";
import { seedFromRelay } from "./relay-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ID = "1834201";

/**
 * An image element the way Cosmos's GraphQL API returns it in a feed, a
 * collection or an element's page: a `MediaElementTile`, trimmed to the fields
 * the reader uses, plus a few it ignores.
 */
function image(id: string | number = ID): JsonObject {
  return {
    __typename: "MediaElementTile",
    id,
    shareUrl: `https://www.cosmos.so/e/${id}`,
    createdAt: "2026-12-06T09:30:00.000Z",
    generatedCaption: { text: "<n>Morning fog over a still pond</n>" },
    media: {
      __typename: "ImageMedia",
      url: "https://cdn.cosmos.so/9f1c2d4e.jpeg?format=jpeg&w=640&q=75",
      width: 1600,
      height: 2000,
    },
    source: {
      __typename: "ElementSource",
      url: "https://www.are.na/block/41",
      author: {
        username: "pondmaker",
        fullName: "Pond Maker",
        profileUrl: "https://www.cosmos.so/pondmaker",
        avatarUrl: "https://cdn.cosmos.so/avatar.jpeg",
      },
    },
    isConnectedToCluster: false,
  };
}

/** A video element: Mux playback beside a thumbnail. */
function video(): JsonObject {
  return {
    ...image(),
    media: {
      __typename: "VideoMedia",
      url: "https://cdn.cosmos.so/9f1c2d4e-still.jpeg",
      mux: {
        playbackUrl: "https://stream.mux.com/abc.m3u8",
        mp4Url: "https://stream.mux.com/abc/high.mp4",
      },
      thumbnail: { url: "https://image.mux.com/abc/thumbnail.jpg" },
    },
  };
}

/** A website element: its page's title, description and screenshot. */
function website(): JsonObject {
  return {
    __typename: "WebsiteElementTile",
    id: Number(ID),
    websiteTitle: "Field notes",
    websiteDescription: "A journal of ponds.",
    media: {
      __typename: "ImageMedia",
      url: "https://cdn.cosmos.so/site-shot.png?w=400",
    },
  };
}

describe("cosmosSeedFromTile", () => {
  it("reads the full-size image, caption and author", () => {
    const seed = cosmosSeedFromTile(image(), ID);
    const capture = seed?.rawJson.capture;

    expect(capture?.url).toBe(`https://www.cosmos.so/e/${ID}`);
    expect(capture?.media).toEqual([
      { url: "https://cdn.cosmos.so/9f1c2d4e.jpeg?format=jpeg", type: "image" },
    ]);
    expect(capture?.author).toEqual({
      handle: "pondmaker",
      name: "Pond Maker",
      profileUrl: "https://www.cosmos.so/pondmaker",
      avatarUrl: "https://cdn.cosmos.so/avatar.jpeg",
    });
    expect(seed?.title).toBe("Morning fog over a still pond");
    expect(seed?.author).toBe("Pond Maker");
    expect(seed?.mediaUrl).toBe(
      "https://cdn.cosmos.so/9f1c2d4e.jpeg?format=jpeg",
    );
    expect(seed?.mediaType).toBe("image");
  });

  it("reads a video with its poster", () => {
    const seed = cosmosSeedFromTile(video(), ID);

    expect(seed?.rawJson.capture?.media).toEqual([
      {
        url: "https://stream.mux.com/abc/high.mp4",
        type: "video",
        posterUrl: "https://image.mux.com/abc/thumbnail.jpg",
      },
    ]);
    expect(seed?.mediaType).toBe("video");
  });

  it("reads a website element with a numeric id", () => {
    const seed = cosmosSeedFromTile(website(), ID);

    expect(seed?.title).toBe("Field notes");
    expect(seed?.description).toBe("A journal of ponds.");
    expect(seed?.rawJson.capture?.media).toEqual([
      { url: "https://cdn.cosmos.so/site-shot.png", type: "image" },
    ]);
  });

  it("reads nothing for another element, a tile without media, or anything else", () => {
    expect(cosmosSeedFromTile(image("1834299"), ID)).toBeNull();
    const bare = image();
    delete bare.media;
    expect(cosmosSeedFromTile(bare, ID)).toBeNull();
    expect(
      cosmosSeedFromTile({ ...image(), __typename: "User" }, ID),
    ).toBeNull();
    expect(
      cosmosSeedFromTile({ ...image(), media: { url: 7, mux: [] } }, ID),
    ).toBeNull();
    expect(cosmosSeedFromTile(ID, ID)).toBeNull();
    expect(cosmosSeedFromTile(null, ID)).toBeNull();
    expect(cosmosSeedFromTile([image()], ID)).toBeNull();
  });
});

describe("seedFromRelay for Cosmos", () => {
  it("seeds a relayed save with the element the page received, fresh enough to skip harvest", () => {
    const relay = CaptureSeedSchema.parse({
      source: "cosmos",
      observedAt: NOW - 60_000,
      post: image(),
    });
    const seed = seedFromRelay(`https://www.cosmos.so/e/${ID}`, relay, NOW);

    expect(seed?.rawJson.extractorId).toBe("cosmos-relay-seed");
    expect(seed?.rawJson.extractedAt).toBe(
      new Date(NOW - 60_000).toISOString(),
    );
    expect(seed?.rawJson.capture?.media).toHaveLength(1);
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("drops a Seed for another element, another Source, or one past freshness", () => {
    const url = `https://www.cosmos.so/e/${ID}`;
    expect(
      seedFromRelay(
        url,
        { source: "cosmos", observedAt: NOW, post: image("1834299") },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "tiktok", observedAt: NOW, post: image() },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "cosmos", observedAt: NOW - 2 * DAY_MS, post: image() },
        NOW,
      ),
    ).toBeNull();
  });
});
