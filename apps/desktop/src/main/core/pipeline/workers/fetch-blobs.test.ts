import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { fetchMediaBatch } from "../../../lib/blob";
import { TerminalError, TransientError } from "../extractors/errors";
import {
  changedMediaPlan,
  collectMediaUrls,
  deferredVideoUrls,
  exhaustedMediaUrls,
  fetchedFileKind,
  lostCaptureMedia,
  missingMediaUrls,
  requireFetchedMedia,
  retryWebPageMisses,
  settleMediaFetches,
  unfetchedMediaUrls,
} from "./fetch-blobs";

const previewFile = {
  filename: "media-1.png",
  path: "/tmp/pond-fetch-blobs/download-0",
  size: 1,
  sha256: "4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a",
};

it("retries a GitHub star's generated card, then uses the text cover", () => {
  const generated = "https://opengraph.githubassets.com/1/vercel/next.js";
  const missed = settleMediaFetches(
    [{ url: generated, file: null, miss: "transient" }],
    { optionalGeneratedCard: true },
  );
  expect(missed).toEqual({
    fetched: [],
    transientMisses: 1,
    generatedCardMissed: false,
  });

  const last = settleMediaFetches(
    [{ url: generated, file: null, miss: "transient" }],
    { optionalGeneratedCard: true, finalAttempt: true },
  );
  expect(last).toEqual({
    fetched: [],
    transientMisses: 0,
    generatedCardMissed: true,
  });

  const gone = settleMediaFetches(
    [{ url: generated, file: null, miss: "permanent" }],
    { optionalGeneratedCard: true },
  );
  expect(gone).toEqual({
    fetched: [],
    transientMisses: 1,
    generatedCardMissed: false,
  });

  const goneFinal = settleMediaFetches(
    [{ url: generated, file: null, miss: "permanent" }],
    { optionalGeneratedCard: true, finalAttempt: true },
  );
  expect(goneFinal).toEqual({
    fetched: [],
    transientMisses: 0,
    generatedCardMissed: true,
  });

  const saved = settleMediaFetches([{ url: generated, file: previewFile }], {
    optionalGeneratedCard: true,
  });
  expect(saved.generatedCardMissed).toBe(false);
  expect(saved.fetched).toEqual([{ url: generated, file: previewFile }]);
  expect(saved.transientMisses).toBe(0);
});

it("still retries a required image when the generated card misses", () => {
  const custom =
    "https://repository-images.githubusercontent.com/70107786/4602445c";
  const generated = "https://opengraph.githubassets.com/1/vercel/next.js";

  expect(() =>
    settleMediaFetches(
      [
        { url: custom, file: null, miss: "transient" },
        { url: generated, file: null, miss: "transient" },
      ],
      { optionalGeneratedCard: true },
    ),
  ).toThrow(TransientError);

  const saved = settleMediaFetches(
    [
      { url: custom, file: previewFile },
      { url: generated, file: null, miss: "transient" },
    ],
    { optionalGeneratedCard: true },
  );
  expect(saved.transientMisses).toBe(0);
  expect(saved.generatedCardMissed).toBe(false);
  expect(saved.fetched).toEqual([{ url: custom, file: previewFile }]);
});

it("still retries GitHub's generated card for other sources", () => {
  expect(() =>
    settleMediaFetches([
      {
        url: "https://opengraph.githubassets.com/1/vercel/next.js",
        file: null,
        miss: "transient",
      },
    ]),
  ).toThrow(TransientError);
});

it("fails the task when every captured media URL is permanently unavailable", () => {
  const mediaUrl =
    "https://i.pinimg.com/originals/96/1a/da/961adaf7db83e6d449a67674731c29d5.jpg";

  expect(() =>
    requireFetchedMedia([{ url: mediaUrl, file: null, miss: "permanent" }], 1),
  ).toThrow(TerminalError);
});

it("fails with a bot protection error when a challenge blocks every download", () => {
  const mediaUrl = "https://site.example/_next/image?url=%2Fa.png&w=3840";

  expect(() =>
    requireFetchedMedia([{ url: mediaUrl, file: null, miss: "challenged" }], 1),
  ).toThrow(
    new TerminalError("fetch-blobs: 1/1 media blocked by bot protection"),
  );
});

describe("a cover link that answers with a web page", () => {
  const pageUrl = "https://shop.example/products/widget";
  const missed = [{ url: pageUrl, file: null, miss: "not_media" as const }];

  it("retries on the first attempts, in case the page is a temporary block", () => {
    for (const attempt of [1, 2]) {
      expect(() =>
        requireFetchedMedia(retryWebPageMisses(missed, attempt), 1),
      ).toThrow(TransientError);
    }
  });

  it("fails on the third attempt and names the cause", () => {
    const settled = retryWebPageMisses(missed, 3);

    expect(() => requireFetchedMedia(settled, 1)).toThrow(
      new TerminalError(
        "fetch-blobs: 1/1 media links returned a web page instead of a file",
      ),
    );
    expect(exhaustedMediaUrls(settled)).toEqual([pageUrl]);
  });

  it("fails at once in a run that has no retry", () => {
    expect(() => requireFetchedMedia(retryWebPageMisses(missed), 1)).toThrow(
      TerminalError,
    );
  });
});

const tweetWithVideo = storedAsRawJson({
  capture: {
    media: [
      { type: "image", url: "https://pbs.twimg.com/media/a.jpg" },
      {
        type: "video",
        url: "https://video.twimg.com/ext_tw_video/1/vid/720x1280/b.mp4",
      },
    ],
  },
});

it("leaves direct videos out when auto-download is off", () => {
  expect(collectMediaUrls(tweetWithVideo, { includeVideo: false })).toEqual([
    "https://pbs.twimg.com/media/a.jpg",
  ]);
});

it("collects nothing from a video-only capture when auto-download is off", () => {
  const videoOnly = storedAsRawJson({
    capture: {
      media: [
        {
          type: "video",
          url: "https://video.twimg.com/ext_tw_video/1/vid/720x1280/b.mp4",
        },
      ],
    },
  });

  expect(collectMediaUrls(videoOnly, { includeVideo: false })).toEqual([]);
});

it("includes direct videos when auto-download is on", () => {
  expect(collectMediaUrls(tweetWithVideo, { includeVideo: true })).toHaveLength(
    2,
  );
});

it("skips the author's avatar stored as tweet media", () => {
  const withAvatar = storedAsRawJson({
    capture: {
      media: [
        {
          type: "image",
          url: "https://pbs.twimg.com/profile_images/1/a_normal.jpg?name=orig",
        },
      ],
    },
  });

  expect(collectMediaUrls(withAvatar, { includeVideo: false })).toEqual([]);
});

it("records only settled misses as exhausted", () => {
  const mediaUrl = "https://i.pinimg.com/originals/96/1a/da/a.jpg";
  const other = "https://i.pinimg.com/originals/96/1a/da/b.jpg";

  expect(
    exhaustedMediaUrls([
      { url: mediaUrl, file: null, miss: "permanent" },
      { url: other, file: null, miss: "transient" },
      {
        url: "https://i.pinimg.com/originals/96/1a/da/c.jpg",
        file: previewFile,
      },
    ]),
  ).toEqual([mediaUrl]);

  expect(
    exhaustedMediaUrls([{ url: mediaUrl, file: null, miss: "challenged" }]),
  ).toEqual([mediaUrl]);

  expect(
    exhaustedMediaUrls([{ url: mediaUrl, file: null, miss: "transient" }]),
  ).toEqual([]);
});

it("records every unfetched url for the final generated-card fallback", () => {
  const generated = "https://opengraph.githubassets.com/1/vercel/next.js";

  expect(
    unfetchedMediaUrls([
      { url: generated, file: null, miss: "transient" },
      {
        url: "https://i.pinimg.com/originals/96/1a/da/c.jpg",
        file: previewFile,
      },
    ]),
  ).toEqual([generated]);
});

it("names the failure when a download is over the size limit", () => {
  expect(() =>
    requireFetchedMedia(
      [{ url: "https://files.example/big.pdf", file: null, miss: "too_large" }],
      1,
    ),
  ).toThrow("1/1 media over the download size limit");
});

describe("a direct video over the download size limit", () => {
  const image = "https://pbs.twimg.com/media/a.jpg";
  const video = "https://video.twimg.com/ext_tw_video/1/vid/720x1280/b.mp4";

  /** Answers the video with a 60 MB length and the image with `imageStatus`. */
  async function download(urls: Array<string>, imageStatus = 200) {
    const stagingDir = await mkdtemp(join(tmpdir(), "pond-fetch-blobs-test-"));
    onTestFinished(() => rm(stagingDir, { recursive: true, force: true }));
    return fetchMediaBatch(
      urls.map((url) => ({ url })),
      {
        stagingDir,
        fetcher: async (url) =>
          url === video
            ? new Response("video", {
                headers: {
                  "content-type": "video/mp4",
                  "content-length": String(60 * 1024 * 1024),
                },
              })
            : new Response("image", {
                status: imageStatus,
                headers: { "content-type": "image/jpeg" },
              }),
      },
    );
  }

  function settle(
    results: Awaited<ReturnType<typeof download>>,
    source: "twitter" | "web",
  ) {
    const deferred = deferredVideoUrls(results, {
      source,
      rawJson: tweetWithVideo,
    });
    return settleMediaFetches(results, { videoDeferred: deferred.size > 0 });
  }

  it("leaves a video-only post to yt-dlp and the poster", async () => {
    const results = await download([video]);

    expect(results).toMatchObject([{ url: video, miss: "too_large" }]);
    expect(settle(results, "twitter")).toEqual({
      fetched: [],
      transientMisses: 0,
      generatedCardMissed: false,
    });
  });

  it("keeps the post when its image is gone too", async () => {
    const results = await download([image, video], 404);

    expect(settle(results, "twitter").fetched).toEqual([]);
  });

  it("stays partial when the rest of the post is stored", async () => {
    const results = await download([image, video], 404);
    const deferred = deferredVideoUrls(results, {
      source: "twitter",
      rawJson: tweetWithVideo,
    });

    expect(
      settleMediaFetches(results, { othersStored: true, videoDeferred: true }),
    ).toMatchObject({ fetched: [], transientMisses: 0 });
    expect(
      exhaustedMediaUrls(results).filter((url) => !deferred.has(url)),
    ).toEqual([image]);
  });

  it("still retries an image that may come back", async () => {
    const results = await download([image, video], 503);

    expect(() => settle(results, "twitter")).toThrow(TransientError);
  });

  it("fails where no later step downloads videos", async () => {
    const results = await download([video]);

    expect(() => settle(results, "web")).toThrow(
      "1/1 media over the download size limit",
    );
  });
});

it("stores a direct file by its own type", () => {
  expect(fetchedFileKind({ filename: "report.pdf" }, true)).toBe("document");
  expect(
    fetchedFileKind({ filename: "export", mimeType: "application/pdf" }, true),
  ).toBe("document");
  expect(fetchedFileKind({ filename: "song.mp3" }, true)).toBe("audio");
  expect(fetchedFileKind({ filename: "photo.jpg" }, true)).toBe("image");
  expect(fetchedFileKind({ filename: "archive.zip" }, true)).toBe("file");
});

it("keeps harvested post media as images or videos whatever their extension", () => {
  expect(fetchedFileKind({ filename: "image-1.bin" }, false)).toBe("image");
  expect(
    fetchedFileKind({ filename: "image-2.php", mimeType: "image/jpeg" }, false),
  ).toBe("image");
  expect(fetchedFileKind({ filename: "video-1.mp4" }, false)).toBe("video");
});

it("finds a stored direct file by its URL", () => {
  const url = "https://files.example/report.pdf";
  expect(
    missingMediaUrls(
      [url],
      [
        {
          kind: "document",
          path: "report.pdf",
          sha256: "0",
          size: 1,
          sourceUrl: url,
        },
      ],
    ),
  ).toEqual([]);
});

it("does not let a document added by hand stand in for a missing image", () => {
  const urls = ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"];
  expect(
    missingMediaUrls(urls, [
      { kind: "image", path: "image-1.jpg", sha256: "0", size: 1 },
      { kind: "document", path: "notes.pdf", sha256: "1", size: 1 },
    ]),
  ).toEqual(urls);
});

it("keeps a post partial when its missing file is gone and the rest are stored", () => {
  const gone = [
    {
      url: "https://cdn.example/4.jpg",
      file: null,
      miss: "permanent" as const,
    },
  ];

  expect(settleMediaFetches(gone, { othersStored: true })).toEqual({
    fetched: [],
    transientMisses: 0,
    generatedCardMissed: false,
  });
  expect(() => settleMediaFetches(gone)).toThrow(TerminalError);
  expect(() =>
    settleMediaFetches(
      [{ url: "https://cdn.example/4.jpg", file: null, miss: "transient" }],
      { othersStored: true },
    ),
  ).toThrow(TransientError);
});

describe("changedMediaPlan", () => {
  const image = { kind: "image" as const, path: "a.jpg", sha256: "a", size: 1 };
  const stored = [{ ...image, sourceUrl: "https://cdn.example/1.jpg" }];

  it("replaces stored media only with a complete download", () => {
    const counts = { requested: 4, deferredVideos: 0 };

    expect(
      changedMediaPlan(stored, ["image"], { ...counts, downloaded: 4 }),
    ).toBe("replace");
    expect(
      changedMediaPlan(stored, ["image"], { ...counts, downloaded: 3 }),
    ).toBe("keep");
  });

  it("adds a partial download beside an image added by hand", () => {
    expect(
      changedMediaPlan([image], ["image"], {
        requested: 4,
        downloaded: 3,
        deferredVideos: 0,
      }),
    ).toBe("add");
  });

  it("replaces images when the only file left out is a video yt-dlp handles", () => {
    const counts = { requested: 3, downloaded: 2, deferredVideos: 1 };

    expect(changedMediaPlan(stored, ["image"], counts)).toBe("replace");
    expect(changedMediaPlan(stored, ["image", "video"], counts)).toBe("keep");
  });
});

it("counts the files a partial post lost", () => {
  const urls = [1, 2, 3, 4].map((n) => `https://cdn.example/${n}.jpg`);
  const files = urls.slice(0, 3).map((sourceUrl, index) => ({
    kind: "image" as const,
    path: `media-${index}.jpg`,
    sha256: `${index}`,
    size: 1,
    sourceUrl,
  }));
  const raw = (extras?: { mediaFetchExhausted: object }) =>
    storedAsRawJson({
      capture: {
        media: urls.map((url) => ({ type: "image", url })),
        extras,
      },
    });
  const marked = raw({
    mediaFetchExhausted: {
      at: "2026-12-02T00:00:00.000Z",
      urls: ["https://cdn.example/4.jpg"],
    },
  });

  expect(lostCaptureMedia({ rawJson: marked, files })).toEqual({
    expected: 4,
    found: 3,
  });
  expect(lostCaptureMedia({ rawJson: raw(), files })).toBeNull();
});
