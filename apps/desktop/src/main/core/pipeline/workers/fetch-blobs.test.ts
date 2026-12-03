import { storedAsRawJson } from "@pond/schema/raw-schema";
import { expect, it } from "vitest";
import { TerminalError, TransientError } from "../extractors/errors";
import {
  collectMediaUrls,
  exhaustedMediaUrls,
  fetchedFileKind,
  holdsDownloadedMedia,
  lostCaptureMedia,
  missingMediaUrls,
  requireFetchedMedia,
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

it("tells earlier downloads apart from an image added by hand", () => {
  const image = { kind: "image" as const, path: "a.jpg", sha256: "a", size: 1 };

  expect(
    holdsDownloadedMedia(
      [{ ...image, sourceUrl: "https://cdn.example/1.jpg" }],
      ["image"],
    ),
  ).toBe(true);
  expect(holdsDownloadedMedia([image], ["image"])).toBe(false);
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
