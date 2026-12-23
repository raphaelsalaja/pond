import type { Capture } from "@pond/schema/raw";
import { describe, expect, it } from "vitest";
import type { ListEntry } from "../refresh/harvest/list-types";
import { seedFromListEntry } from "./list-seed";

const NOW = new Date("2026-12-23T10:00:00.000Z");
const URL = "https://www.instagram.com/p/DeEvTWUNxvZ/";
const IMAGE = "https://scontent.cdninstagram.com/a.jpg";

function seed(capture?: Partial<Capture>) {
  const entry = { sourceId: "DeEvTWUNxvZ", url: URL };
  if (!capture) return seedFromListEntry("instagram", entry, NOW);
  return seedFromListEntry(
    "instagram",
    {
      ...entry,
      capture: {
        id: "DeEvTWUNxvZ",
        source: "instagram",
        url: URL,
        author: { name: "Maker", handle: "maker" },
        media: [{ url: IMAGE, type: "image" }],
        ...capture,
      },
    },
    NOW,
  );
}

describe("seedFromListEntry", () => {
  it("fills the Save from the post the list already read", () => {
    expect(
      seed({
        title: "Morning light",
        publishedAt: "2026-12-01T10:00:00.000Z",
      }),
    ).toMatchObject({
      rawJson: {
        extractorId: "instagram-list-seed",
        extractedAt: NOW.toISOString(),
      },
      title: "Morning light",
      author: "Maker",
      mediaUrl: IMAGE,
      mediaType: "image",
      publishedAt: new Date("2026-12-01T10:00:00.000Z"),
    });
  });

  it("keeps the harvest for an entry that isn't a whole post", () => {
    expect(seed()).toBeNull();
    expect(seed({ author: undefined })).toBeNull();
    expect(seed({ author: { handle: "[deleted]" } })).toBeNull();
    expect(seed({ media: [] })).toBeNull();
  });

  it("fills a Cosmos element that credits nobody, as its own page does too", () => {
    const url = "https://www.cosmos.so/e/47468665";
    const entry: ListEntry = {
      sourceId: "47468665",
      url,
      capture: {
        id: "47468665",
        source: "cosmos",
        url,
        media: [{ url: "https://cdn.cosmos.so/e618223d", type: "image" }],
      },
    };
    expect(seedFromListEntry("cosmos", entry, NOW)).toMatchObject({
      author: null,
      mediaUrl: "https://cdn.cosmos.so/e618223d",
    });
    expect(seedFromListEntry("arena", entry, NOW)).toBeNull();
  });

  it("keeps the paced harvest in front of a video that yt-dlp has to open the post for", () => {
    const stream = "https://video.bsky.app/watch/1/playlist.m3u8";
    const file = "https://scontent.cdninstagram.com/v.mp4?oe=1";
    expect(seed({ media: [{ url: stream, type: "video" }] })).toBeNull();
    expect(seed({ media: [{ url: file, type: "video" }] })).toMatchObject({
      mediaType: "video",
    });
  });
});
