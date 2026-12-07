import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import { arenaBlockIdOf, rememberArenaBlocks } from "./blocks";

/** An Image block as Are.na's v2 API returns it, trimmed to a few fields. */
const block = {
  id: 2_824_521,
  title: "Studio window",
  class: "Image",
  base_class: "Block",
  created_at: "2026-11-30T09:12:00.000Z",
  image: {
    original: {
      url: "https://d2w9rnfcy7mm78.cloudfront.net/2824521/original_b395a961.png",
      width: 1600,
      height: 1200,
    },
  },
  user: { slug: "ada", full_name: "Ada", base_class: "User", class: "User" },
};

/** `/v2/channels/:slug/contents`: the channel's blocks, plus a channel connected into it. */
const contentsResponse = {
  contents: [
    block,
    {
      id: 9001,
      title: "Influences",
      slug: "influences",
      class: "Channel",
      base_class: "Channel",
    },
  ],
};

/** `POST /v2/channels/:slug/connections`: the block just connected. */
const connectResponse = { ...block, id: 2_824_522, title: "Desk" };

describe("rememberArenaBlocks", () => {
  it("keeps every block in a channel's contents and sends the saved one as the Seed", () => {
    const blocks = createPostCache("arena");

    rememberArenaBlocks(JSON.stringify(contentsResponse), blocks, 1000);

    expect(blocks.seedFor("2824521")).toEqual({
      source: "arena",
      observedAt: 1000,
      post: block,
    });
    expect(blocks.seedFor("9001")).toBeUndefined();
  });

  it("keeps the block a connection returns", () => {
    const blocks = createPostCache("arena");

    rememberArenaBlocks(JSON.stringify(connectResponse), blocks, 2000);

    expect(blocks.seedFor("2824522")).toMatchObject({
      source: "arena",
      post: { id: 2_824_522, title: "Desk" },
    });
  });

  it("ignores bodies without blocks and bodies that aren't JSON", () => {
    const blocks = createPostCache("arena");

    rememberArenaBlocks('{"data":{"me":{"id":1}}}', blocks);
    rememberArenaBlocks('not json "Block"', blocks);
    rememberArenaBlocks(null, blocks);

    expect(blocks.seedFor("1")).toBeUndefined();
  });
});

describe("arenaBlockIdOf", () => {
  it("reads only a v2 block's numeric id", () => {
    expect(arenaBlockIdOf(block)).toBe("2824521");
    expect(arenaBlockIdOf({ ...block, id: "2824521" })).toBe("2824521");
    expect(arenaBlockIdOf({ ...block, id: "abc" })).toBeUndefined();
    expect(arenaBlockIdOf({ ...block, base_class: "Channel" })).toBeUndefined();
    expect(arenaBlockIdOf({ ...block, class: null })).toBeUndefined();
    expect(arenaBlockIdOf(null)).toBeUndefined();
  });
});
