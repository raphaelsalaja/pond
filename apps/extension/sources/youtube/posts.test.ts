import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import { rememberYoutubePlayers, seedFromInitialPlayer } from "./posts";

const ID = "dQw4w9WgXcQ";

const videoDetails = {
  videoId: ID,
  title: "Pond at dawn",
  lengthSeconds: "612",
  author: "Pond Maker",
  thumbnail: {
    thumbnails: [
      {
        url: `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
        width: 480,
        height: 360,
      },
    ],
  },
};
const microformat = {
  playerMicroformatRenderer: { publishDate: "2026-12-06T04:00:00-08:00" },
};

/** An answer from `/youtubei/v1/player`, with the parts a Seed leaves behind. */
const playerResponse = {
  responseContext: { visitorData: "Cgt" },
  playabilityStatus: { status: "OK" },
  streamingData: {
    formats: [{ itag: 18, url: "https://rr1.googlevideo.com/videoplayback" }],
  },
  videoDetails,
  microformat,
  playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
};

describe("rememberYoutubePlayers", () => {
  it("keeps the video and microformat of a player response, and nothing else", () => {
    const posts = createPostCache("youtube");
    rememberYoutubePlayers(JSON.stringify(playerResponse), posts, 700);

    expect(posts.seedFor(ID)).toEqual({
      source: "youtube",
      observedAt: 700,
      post: { videoDetails, microformat },
    });
  });

  it("keeps a player response nested in a Shorts answer", () => {
    const posts = createPostCache("youtube");
    rememberYoutubePlayers(
      JSON.stringify({ entries: [{ command: { playerResponse } }] }),
      posts,
    );

    expect(posts.seedFor(ID)).toBeDefined();
  });

  it("keeps only the video a response is for", () => {
    const posts = createPostCache("youtube");
    rememberYoutubePlayers(JSON.stringify(playerResponse), posts);

    expect(posts.seedFor("aaaaaaaaaaa")).toBeUndefined();
  });

  it("skips a body that isn't JSON, or a video without an id or title", () => {
    const posts = createPostCache("youtube");
    rememberYoutubePlayers('{"videoDetails": not json', posts);
    rememberYoutubePlayers(null, posts);
    rememberYoutubePlayers(
      JSON.stringify({ videoDetails: { videoId: ID } }),
      posts,
    );
    rememberYoutubePlayers(
      JSON.stringify({ videoDetails: { videoId: "short", title: "x" } }),
      posts,
    );

    expect(posts.seedFor(ID)).toBeUndefined();
    expect(posts.seedFor("short")).toBeUndefined();
  });
});

describe("seedFromInitialPlayer", () => {
  it("reads the player a watch page opened with", () => {
    expect(seedFromInitialPlayer(playerResponse, ID, 500)).toEqual({
      source: "youtube",
      observedAt: 500,
      post: { videoDetails, microformat },
    });
  });

  it("reads nothing once the page has moved to another video", () => {
    expect(
      seedFromInitialPlayer(playerResponse, "aaaaaaaaaaa", 500),
    ).toBeUndefined();
  });

  it("reads nothing when the page has no player", () => {
    expect(seedFromInitialPlayer(undefined, ID, 500)).toBeUndefined();
    expect(seedFromInitialPlayer("player", ID, 500)).toBeUndefined();
    expect(seedFromInitialPlayer({ videoDetails: 7 }, ID, 500)).toBeUndefined();
  });
});
