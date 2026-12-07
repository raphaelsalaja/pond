import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { redditSeedFromPost } from "./reddit-seed";
import { seedFromRelay } from "./relay-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A gallery post the way Reddit's JSON API returns it: a `t3` child of the
 * Listing that `/comments/<id>.json` and `/api/info.json` answer with. Trimmed
 * to the fields the reader uses, plus a few it ignores.
 */
function gallery(id = "1h8xk2q", data = galleryData(id)): JsonObject {
  return { kind: "t3", data };
}

function galleryData(id = "1h8xk2q"): JsonObject {
  return {
    id,
    name: `t3_${id}`,
    title: "Finished the walnut desk",
    selftext: "Two months of weekends.",
    author: "woodgrain",
    subreddit: "woodworking",
    subreddit_name_prefixed: "r/woodworking",
    permalink: `/r/woodworking/comments/${id}/finished_the_walnut_desk/`,
    url: `https://www.reddit.com/gallery/${id}`,
    created_utc: 1_796_558_400,
    score: 1204,
    num_comments: 87,
    is_gallery: true,
    is_video: false,
    gallery_data: {
      items: [
        { media_id: "a1", id: 1 },
        { media_id: "b2", id: 2 },
      ],
    },
    media_metadata: {
      a1: {
        status: "valid",
        e: "Image",
        m: "image/jpg",
        s: {
          u: "https://preview.redd.it/a1.jpg?width=3024&amp;s=aa",
          x: 3024,
          y: 4032,
        },
      },
      b2: {
        status: "valid",
        e: "Image",
        m: "image/jpg",
        s: {
          u: "https://preview.redd.it/b2.jpg?width=3024&amp;s=bb",
          x: 3024,
          y: 4032,
        },
      },
    },
  };
}

/** A post with Reddit's own hosted video, as the same API returns it. */
function video(id = "1h9abcd"): JsonObject {
  return {
    kind: "t3",
    data: {
      id,
      title: "Planing a board",
      selftext: "",
      author: "woodgrain",
      subreddit: "woodworking",
      permalink: `/r/woodworking/comments/${id}/planing_a_board/`,
      url: "https://v.redd.it/xyz",
      created_utc: 1_796_558_400,
      is_video: true,
      secure_media: {
        reddit_video: {
          fallback_url: "https://v.redd.it/xyz/DASH_720.mp4?source=fallback",
          dash_url: "https://v.redd.it/xyz/DASHPlaylist.mpd",
          height: 720,
          duration: 12,
        },
      },
      preview: {
        images: [
          {
            source: {
              url: "https://external-preview.redd.it/poster.jpg?s=1&amp;t=2",
            },
          },
        ],
      },
    },
  };
}

describe("redditSeedFromPost", () => {
  it("reads a gallery's images, author and text", () => {
    const seed = redditSeedFromPost(gallery(), "1h8xk2q");
    const capture = seed?.rawJson.capture;

    expect(capture?.media).toEqual([
      { url: "https://preview.redd.it/a1.jpg?width=3024&s=aa", type: "image" },
      { url: "https://preview.redd.it/b2.jpg?width=3024&s=bb", type: "image" },
    ]);
    expect(capture?.author).toEqual({
      handle: "woodgrain",
      profileUrl: "https://www.reddit.com/user/woodgrain/",
    });
    expect(capture?.url).toBe(
      "https://www.reddit.com/r/woodworking/comments/1h8xk2q/finished_the_walnut_desk/",
    );
    expect(capture?.metrics).toEqual({ likes: 1204, comments: 87 });
    expect(capture?.extras).toEqual({ subreddit: "r/woodworking" });
    expect(seed?.title).toBe("Finished the walnut desk");
    expect(seed?.description).toBe("Two months of weekends.");
    expect(seed?.mediaType).toBe("image");
    expect(seed?.mediaUrl).toBe(
      "https://preview.redd.it/a1.jpg?width=3024&s=aa",
    );
    expect(seed?.publishedAt?.toISOString()).toBe("2026-12-06T12:00:00.000Z");
  });

  it("reads a hosted video with its poster", () => {
    const seed = redditSeedFromPost(video(), "1h9abcd");
    expect(seed?.rawJson.capture?.media).toEqual([
      {
        url: "https://v.redd.it/xyz/DASH_720.mp4?source=fallback",
        type: "video",
        posterUrl: "https://external-preview.redd.it/poster.jpg?s=1&t=2",
      },
    ]);
    expect(seed?.mediaType).toBe("video");
    expect(seed?.mediaUrl).toBe(
      "https://external-preview.redd.it/poster.jpg?s=1&t=2",
    );
  });

  it("reads a text post without media", () => {
    const data = galleryData();
    delete data.media_metadata;
    data.url = "https://www.reddit.com/r/woodworking/comments/1h8xk2q/x/";
    const seed = redditSeedFromPost(gallery("1h8xk2q", data), "1h8xk2q");
    expect(seed?.rawJson.capture?.media).toEqual([]);
    expect(seed?.mediaType).toBeNull();
    expect(seed?.title).toBe("Finished the walnut desk");
  });

  it("reads nothing for another post, a deleted author, or an empty thing", () => {
    expect(redditSeedFromPost(gallery(), "zzzzzz")).toBeNull();
    const deleted = { ...galleryData(), author: "[deleted]" };
    expect(
      redditSeedFromPost(gallery("1h8xk2q", deleted), "1h8xk2q"),
    ).toBeNull();
    expect(
      redditSeedFromPost(
        { kind: "t3", data: { id: "1h8xk2q", author: "a" } },
        "1h8xk2q",
      ),
    ).toBeNull();
    expect(
      redditSeedFromPost({ ...gallery(), kind: "t1" }, "1h8xk2q"),
    ).toBeNull();
  });

  it("reads nothing, without throwing, from input that isn't a post", () => {
    const junk: Array<JsonValue> = [
      null,
      "1h8xk2q",
      42,
      [],
      [gallery()],
      { kind: "t3" },
      { kind: "t3", data: null },
      { kind: "t3", data: { id: 5, title: ["x"], media_metadata: "no" } },
      {
        kind: "t3",
        data: { ...galleryData(), created_utc: "soon", score: "lots" },
      },
    ];
    for (const post of junk) {
      expect(() => redditSeedFromPost(post, "1h8xk2q")).not.toThrow();
    }
    expect(redditSeedFromPost(junk[7] ?? null, "1h8xk2q")).toBeNull();
    const loose = redditSeedFromPost(junk[8] ?? null, "1h8xk2q");
    expect(loose?.rawJson.capture?.media).toHaveLength(2);
    expect(loose?.publishedAt).toBeNull();
  });
});

describe("seedFromRelay for Reddit", () => {
  it("seeds a relayed save with the post the page held, fresh enough to skip harvest", () => {
    const relay = CaptureSeedSchema.parse({
      source: "reddit",
      observedAt: NOW - 60_000,
      post: gallery(),
    });
    for (const url of [
      "https://redd.it/1h8xk2q",
      "https://www.reddit.com/r/woodworking/comments/1h8xk2q/finished_the_walnut_desk/",
    ]) {
      const seed = seedFromRelay(url, relay, NOW);
      expect(seed?.rawJson.extractorId).toBe("reddit-relay-seed");
      expect(seed?.rawJson.extractedAt).toBe(
        new Date(NOW - 60_000).toISOString(),
      );
      expect(seed?.rawJson.capture?.media).toHaveLength(2);
      expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
    }
  });

  it("drops a Seed for another post, another Source, or one past freshness", () => {
    const url = "https://redd.it/1h8xk2q";
    expect(
      seedFromRelay(
        url,
        { source: "reddit", observedAt: NOW, post: gallery("other1") },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "instagram", observedAt: NOW, post: gallery() },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        url,
        { source: "reddit", observedAt: NOW - 2 * DAY_MS, post: gallery() },
        NOW,
      ),
    ).toBeNull();
  });
});
