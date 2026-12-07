import { runInNewContext } from "node:vm";
import type { JsonObject } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { buildCosmosListExpression } from "./list";

/** A Library page whose Apollo cache holds `cache`, with timers that fire at once. */
function libraryPage(cache: JsonObject) {
  return {
    location: { pathname: "/library", origin: "https://www.cosmos.so" },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    window: { innerHeight: 800, scrollBy: () => undefined },
    setTimeout: (fn: () => void) => fn(),
    URL,
    __APOLLO_CLIENT__: { cache: { extract: () => cache } },
  };
}

describe("buildCosmosListExpression", () => {
  it("reads the element tiles in the page's Apollo cache, skipping known ones", async () => {
    const page = libraryPage({
      "MediaElementTile:1834201": {
        __typename: "MediaElementTile",
        id: 1_834_201,
        createdAt: "2026-12-06T09:30:00.000Z",
        generatedCaption: { text: "<n>Morning fog</n>" },
        media: {
          __typename: "VideoMedia",
          mux: { mp4Url: "https://stream.mux.com/abc/high.mp4" },
          thumbnail: { url: "https://cdn.cosmos.so/still.jpeg?w=300" },
        },
        source: { author: { username: "pondmaker" } },
      },
      "WebsiteElementTile:1834202": {
        __typename: "WebsiteElementTile",
        id: "1834202",
        websiteTitle: "Field notes",
      },
      "MediaElementTile:1834299": {
        __typename: "MediaElementTile",
        id: 1_834_299,
      },
    });
    const result = await runInNewContext(
      buildCosmosListExpression({ knownIds: ["1834299"] }),
      page,
    );

    expect(result).toEqual({
      ok: true,
      reachedEnd: true,
      entries: [
        {
          sourceId: "1834202",
          url: "https://www.cosmos.so/e/1834202",
          title: "Field notes",
          mediaType: "link",
        },
        {
          sourceId: "1834201",
          url: "https://www.cosmos.so/e/1834201",
          title: "Morning fog",
          author: "@pondmaker",
          mediaUrl: "https://stream.mux.com/abc/high.mp4",
          mediaUrls: [
            {
              url: "https://stream.mux.com/abc/high.mp4",
              type: "video",
              poster: "https://cdn.cosmos.so/still.jpeg",
            },
          ],
          mediaType: "video",
          savedAt: "2026-12-06T09:30:00.000Z",
        },
      ],
    });
  });
});
