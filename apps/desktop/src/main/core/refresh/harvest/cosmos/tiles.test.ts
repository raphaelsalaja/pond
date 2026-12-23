import type { JsonObject } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import {
  CosmosClusterConnectionsDataSchema,
  CosmosLibraryDataSchema,
  pageFromClusterConnections,
  pageFromLibrary,
} from "./listing";
import { collectionQuery, libraryQuery, readTiles } from "./tiles";

const CDN = "https://cdn.cosmos.so";

/** Elements as Cosmos's API returned them for public collections, asked with `collectionQuery`. */
const IMAGE = {
  __typename: "MediaElementTile",
  id: 1_997_503_906,
  shareUrl: "https://www.cosmos.so/e/1997503906",
  createdAt: "2026-02-09T20:24:59.071869Z",
  generatedCaption: { text: "A young <n>Sylvester the Cat</n>." },
  product: null,
  source: {
    author: {
      username: "jonestie6",
      fullName: "Tie Jones",
      profileUrl: "https://www.instagram.com/jonestie6",
      avatarUrl: null,
    },
  },
  media: { __typename: "StaticImage", url: `${CDN}/d3047ab1` },
};
const ANIMATED = {
  __typename: "WebsiteElementTile",
  id: 1_152_717_739,
  shareUrl: "https://www.cosmos.so/e/1152717739",
  generatedCaption: { text: "" },
  product: null,
  source: { author: null },
  media: {
    __typename: "AnimatedImage",
    url: `${CDN}/dc212b79`,
    video: { url: `${CDN}/567ccc98.mp4` },
  },
  websiteTitle: "XFL — Paulo Assunção",
  websiteDescription: "cargo.site",
};
const VIDEO = {
  __typename: "MediaElementTile",
  id: 107_711_990,
  shareUrl: "https://www.cosmos.so/e/107711990",
  generatedCaption: null,
  product: null,
  source: null,
  media: {
    __typename: "Video",
    url: "https://video.cosmos.so/e9001d8a.mp4",
    thumbnail: { url: `${CDN}/2297faf4` },
  },
};
const PRODUCT = {
  ...VIDEO,
  id: 1_319_553_136,
  shareUrl: "https://www.cosmos.so/e/1319553136",
  product: {
    name: "Eco Fur Adjustable Trooper Hat",
    brand: { name: "ANOETIC" },
  },
  media: { __typename: "StaticImage", url: `${CDN}/01a219cd` },
};
const TEXT = {
  __typename: "TextElementTile",
  id: 12,
  shareUrl: "https://www.cosmos.so/e/12",
};

function libraryCaptures(...items: Array<JsonObject>) {
  const page = pageFromLibrary(
    CosmosLibraryDataSchema.parse({ allElementsV2: { items } }),
  );
  return page.entries.map((entry) => entry.capture);
}

describe("list tiles", () => {
  it("carry an image element's picture, caption and author", () => {
    expect(libraryCaptures(IMAGE)).toEqual([
      expect.objectContaining({
        id: "1997503906",
        source: "cosmos",
        url: "https://www.cosmos.so/e/1997503906",
        title: "A young Sylvester the Cat.",
        author: expect.objectContaining({
          name: "Tie Jones",
          handle: "jonestie6",
        }),
        media: [{ url: `${CDN}/d3047ab1`, type: "image" }],
      }),
    ]);
  });

  it("carry an animated image's and a video's own file", () => {
    const [animated, video] = libraryCaptures(ANIMATED, VIDEO);
    expect(animated).toMatchObject({
      title: "XFL — Paulo Assunção",
      media: [
        {
          url: `${CDN}/567ccc98.mp4`,
          type: "video",
          posterUrl: `${CDN}/dc212b79`,
        },
      ],
    });
    expect(video?.media).toEqual([
      {
        url: "https://video.cosmos.so/e9001d8a.mp4",
        type: "video",
        posterUrl: `${CDN}/2297faf4`,
      },
    ]);
  });

  it("title a product by its name and brand, as its page does", () => {
    expect(libraryCaptures(PRODUCT)[0]?.title).toBe(
      "Eco Fur Adjustable Trooper Hat - ANOETIC",
    );
  });

  it("leave an element without media to read its own page", () => {
    expect(libraryCaptures(TEXT, { id: 11 })).toEqual([undefined, undefined]);
  });

  it("fill a collection's elements too", () => {
    const data = { clusterConnections: { items: [{ element: IMAGE }] } };
    const page = pageFromClusterConnections(
      CosmosClusterConnectionsDataSchema.parse(data),
    );
    expect(page.entries[0]?.capture?.media).toHaveLength(1);
  });
});

describe("readTiles", () => {
  /** Answers each query with the next status, and records whether it asked for the posts. */
  async function read(...statuses: Array<number>) {
    const asked: Array<string> = [];
    const result = await readTiles(async (tile) => {
      asked.push(libraryQuery(tile));
      const status = statuses.shift() ?? 200;
      return status === 200
        ? { ok: true, json: "page" }
        : { ok: false, status };
    });
    return { result, posts: asked.map((query) => query.includes("media {")) };
  }

  it("asks for the whole post", async () => {
    expect(await read(200)).toEqual({
      result: { ok: true, json: "page" },
      posts: [true],
    });
  });

  it("asks again for ids alone when Cosmos rejects the page", async () => {
    expect(await read(400, 200)).toEqual({
      result: { ok: true, json: "page" },
      posts: [true, false],
    });
  });

  it.each([0, 401, 403, 429])("doesn't ask again after %i", async (status) => {
    expect(await read(status)).toEqual({
      result: { ok: false, status },
      posts: [true],
    });
  });

  it("defines the media fragment only where it is used", async () => {
    await readTiles(async (tile) => {
      for (const query of [libraryQuery(tile), collectionQuery(tile)]) {
        expect(query.includes("...PondMedia")).toBe(
          query.includes("fragment PondMedia"),
        );
      }
      return { ok: false, status: 400 };
    });
  });
});
