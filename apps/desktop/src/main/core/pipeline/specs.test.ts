import type { RawJson } from "@pond/schema/raw";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import type { StoredRawJsonInput } from "@pond/schema/raw-schema";
import { descriptorFor, EXTERNAL_SOURCE_IDS } from "@pond/schema/sources";
import { describe, expect, it } from "vitest";
import {
  countCaptureVideos,
  expectedVideoDownloads,
  planOps,
  requiredCaptureFields,
  resolveYtDlpTarget,
} from "./specs";

/** Older stored rows hold partial captures; tolerating them is the promise under test. */
function storedRawJson(value: StoredRawJsonInput): RawJson {
  return storedAsRawJson(structuredClone(value));
}

describe("planOps", () => {
  it("captures Threads and Bluesky posts like tweets and skips text covers", () => {
    const ops = planOps("threads");
    expect(ops).toContain("capture_tweet");
    expect(ops).not.toContain("render_text_cover");
    expect(ops).not.toContain("archive_page");
    expect(planOps("twitter")).toEqual(ops);
    expect(planOps("bluesky")).toEqual(ops);
  });

  it("fetches the avatar before rendering a card so the render reads it from disk", () => {
    for (const plan of [
      planOps("web", "https://example.com/page"),
      planOps("github", "https://github.com/raphaelsalaja"),
      planOps("twitter", "https://x.com/vercel"),
    ]) {
      expect(plan.indexOf("fetch_avatar")).toBeGreaterThanOrEqual(0);
      expect(plan.indexOf("fetch_avatar")).toBeLessThan(
        plan.indexOf("render_text_cover"),
      );
    }
  });

  it("renders identity cards instead of post cards for profile URLs", () => {
    const ops = planOps("twitter", "https://x.com/vercel");
    expect(ops).not.toContain("capture_tweet");
    expect(ops).toContain("render_text_cover");
    expect(ops).not.toContain("archive_page");
    expect(planOps("bluesky", "https://bsky.app/profile/vercel.com")).toEqual(
      ops,
    );
  });
});

describe("expectedVideoDownloads", () => {
  it("counts every capture.media video, including quoted clips", () => {
    expect(
      countCaptureVideos(
        storedRawJson({
          capture: {
            media: [
              { type: "video", url: "https://video.twimg.com/a.mp4" },
              { type: "image", url: "https://pbs.twimg.com/b.jpg" },
            ],
            quoted: {
              id: "q",
              source: "twitter",
              url: "https://x.com/b/status/2",
              media: [{ type: "video", url: "https://video.twimg.com/c.mp4" }],
            },
          },
        }),
      ),
    ).toBe(2);
    expect(
      expectedVideoDownloads({
        mediaType: "video",
        rawJson: storedRawJson({
          capture: {
            media: [{ type: "video", url: "https://video.twimg.com/a.mp4" }],
            quoted: {
              id: "q",
              source: "twitter",
              url: "https://x.com/b/status/2",
              media: [{ type: "video", url: "https://video.twimg.com/c.mp4" }],
            },
          },
        }),
      }),
    ).toBe(2);
  });

  it("falls back to one when mediaType is video and capture lists none", () => {
    expect(
      expectedVideoDownloads({
        mediaType: "video",
        rawJson: storedRawJson({}),
      }),
    ).toBe(1);
    expect(
      expectedVideoDownloads({
        mediaType: "image",
        rawJson: storedRawJson({}),
      }),
    ).toBe(0);
  });
});

describe("source download capabilities", () => {
  /** Quality, codec, and extras settings only reach videos through yt-dlp. */
  it("offers yt-dlp settings only where ingest can run yt-dlp", () => {
    const unreachable = EXTERNAL_SOURCE_IDS.filter(
      (source) =>
        !planOps(source).includes("fetch_video_ytdlp") ||
        resolveYtDlpTarget({
          source,
          url: "https://example.com/post",
          rawJson: null,
        }) === null,
    );
    expect(unreachable).toEqual(["pinterest", "threads", "github"]);
    for (const source of unreachable) {
      const { video } = descriptorFor(source).downloads;
      expect(video === undefined || video.path === "direct").toBe(true);
    }
  });
});

function requiredForTiktok(type: "image" | "video") {
  return requiredCaptureFields({
    source: "tiktok",
    rawJson: storedRawJson({
      capture: { media: [{ type, url: "https://p16.tiktokcdn.com/1" }] },
    }),
  });
}

describe("requiredCaptureFields", () => {
  it("expects a duration from TikTok videos but not photo posts", () => {
    expect(requiredForTiktok("video")).toEqual(["author", "capture.duration"]);
    expect(requiredForTiktok("image")).toEqual(["author"]);
  });
});
