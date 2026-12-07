import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import { rememberCosmosElements, seedFromApolloData } from "./posts";

const ID = "1834201";

/** An element as Cosmos's GraphQL API returns it, trimmed to a few fields. */
const tile = {
  __typename: "MediaElementTile",
  id: 1_834_201,
  shareUrl: `https://www.cosmos.so/e/${ID}`,
  media: {
    __typename: "ImageMedia",
    url: "https://cdn.cosmos.so/9f1c2d4e.jpeg?format=jpeg&w=640",
  },
  source: { author: { username: "pondmaker" } },
};

/** A page of a feed: tiles inside a connection. */
const feedResponse = {
  data: {
    feed: {
      __typename: "ElementTileConnection",
      items: [tile],
      meta: { nextPageCursor: "c2" },
    },
  },
};

describe("rememberCosmosElements", () => {
  it("keeps the elements a feed page returned", () => {
    const posts = createPostCache("cosmos");
    rememberCosmosElements(JSON.stringify(feedResponse), posts, 700);

    expect(posts.seedFor(ID)).toEqual({
      source: "cosmos",
      observedAt: 700,
      post: tile,
    });
  });

  it("keeps a whole tile over one a later query trimmed to its id", () => {
    const posts = createPostCache("cosmos");
    rememberCosmosElements(JSON.stringify(feedResponse), posts, 700);
    rememberCosmosElements(
      JSON.stringify({
        data: { element: { __typename: "MediaElementTile", id: ID } },
      }),
      posts,
      800,
    );

    expect(posts.seedFor(ID)).toMatchObject({ observedAt: 700, post: tile });
  });

  it("ignores responses without element tiles and bodies that are not JSON", () => {
    const posts = createPostCache("cosmos");
    rememberCosmosElements('{"data":{"me":{"id":1}}}', posts);
    rememberCosmosElements("<html>ElementTile</html>", posts);
    rememberCosmosElements(null, posts);

    expect(posts.seedFor(ID)).toBeUndefined();
  });
});

describe("seedFromApolloData", () => {
  it("finds the element in the data an element page was rendered with", () => {
    const transport = [{ rehydrate: {}, events: [{ value: feedResponse }] }];

    expect(
      seedFromApolloData([null, JSON.stringify(transport)], ID, 500),
    ).toEqual({ source: "cosmos", observedAt: 500, post: tile });
  });

  it("finds nothing for another element or data that is not JSON", () => {
    expect(
      seedFromApolloData([JSON.stringify(feedResponse)], "99", 500),
    ).toBeUndefined();
    expect(
      seedFromApolloData([`{"ElementTile":${ID}`], ID, 500),
    ).toBeUndefined();
  });
});
