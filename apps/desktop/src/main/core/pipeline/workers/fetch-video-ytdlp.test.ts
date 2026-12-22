import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_VIDEO_DOWNLOAD } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import type { DownloadRequest } from "@shared/downloader-contracts";
import { describe, expect, it } from "vitest";
import type { persistSave as persistSaveImpl } from "../../persist-save";
import type { downloadCapturedVideos as downloadCapturedVideosImpl } from "../../refresh/captured-video";
import type {
  DownloadedVideoItem,
  downloadVideo as downloadVideoImpl,
} from "../../refresh/yt-dlp";
import type { downloadCaptions as downloadCaptionsImpl } from "../../refresh/yt-dlp-captions";
import { TerminalError, TransientError } from "../extractors/errors";
import { classifyError, isTerminalTaskError } from "../retry-policy";
import { skippedAtSizeLimit } from "../video-size-limit";
import { runFetchVideoYtdlp } from "./fetch-video-ytdlp";
import type { VideoDownloadSave } from "./fetch-video-ytdlp";

const videoSave: VideoDownloadSave = {
  source: "youtube",
  url: "https://www.youtube.com/watch?v=yt1",
  accountId: null,
  author: null,
  mediaType: "video",
  files: [],
  rawJson: storedAsRawJson({
    capture: {
      media: [{ type: "video", url: "https://www.youtube.com/watch?v=yt1" }],
    },
  }),
};

function request(patch: Partial<DownloadRequest> = {}): DownloadRequest {
  return {
    mode: "video",
    maxHeight: null,
    audioFormat: "mp3",
    range: null,
    subtitleLang: null,
    container: null,
    fps: null,
    compression: "original",
    transcriptFormat: "txt",
    ...patch,
  };
}

async function producedFile(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pond-fetch-video-test-"));
  const path = join(dir, name);
  await writeFile(path, "media");
  return path;
}

type VideoDownload = Awaited<ReturnType<typeof downloadVideoImpl>>;
type CaptionsDownload = Awaited<ReturnType<typeof downloadCaptionsImpl>>;
type CapturedDownload = Awaited<ReturnType<typeof downloadCapturedVideosImpl>>;

function setup(
  autoDownload: boolean,
  save: VideoDownloadSave = videoSave,
  results: {
    video?: VideoDownload;
    captured?: CapturedDownload;
    captions?: CaptionsDownload;
  } = {},
) {
  const videoDownloads: Array<Parameters<typeof downloadVideoImpl>[0]> = [];
  const capturedDownloads: Array<
    Parameters<typeof downloadCapturedVideosImpl>[0]
  > = [];
  const captionDownloads: Array<Parameters<typeof downloadCaptionsImpl>[0]> =
    [];
  const persisted: Array<Parameters<typeof persistSaveImpl>> = [];
  const prefsSources: Array<Source | null | undefined> = [];
  const runtime = {
    readSave: async () => save,
    getVideoDownloadPrefs: async (source?: Source | null) => {
      prefsSources.push(source);
      return { ...DEFAULT_VIDEO_DOWNLOAD, autoDownload };
    },
    downloadVideo: async (
      args: Parameters<typeof downloadVideoImpl>[0],
    ): Promise<VideoDownload> => {
      videoDownloads.push(args);
      return results.video ?? { ok: false, reason: "failed" };
    },
    downloadCapturedVideos: async (
      args: Parameters<typeof downloadCapturedVideosImpl>[0],
    ): Promise<CapturedDownload> => {
      capturedDownloads.push(args);
      return results.captured ?? { ok: false, reason: "none" };
    },
    downloadCaptions: async (
      args: Parameters<typeof downloadCaptionsImpl>[0],
    ): Promise<CaptionsDownload> => {
      captionDownloads.push(args);
      return results.captions ?? null;
    },
    isAutoVideoBlockedByStorageGuard: () => false,
    persistSave: async (...args: Parameters<typeof persistSaveImpl>) => {
      persisted.push(args);
      return null;
    },
    transcodeItems: async ({
      items,
    }: {
      items: ReadonlyArray<DownloadedVideoItem>;
    }) => ({
      items: [...items],
      cleanup: async () => {},
    }),
  };
  return {
    runtime,
    videoDownloads,
    capturedDownloads,
    captionDownloads,
    persisted,
    prefsSources,
  };
}

function downloadedVideoItem(
  path: string,
  posterPath: string,
  width: number,
): DownloadedVideoItem {
  return {
    path,
    mimeType: "video/mp4",
    size: 5,
    infoJson: { width, height: 1920 },
    posterPath,
    posterMimeType: "image/jpeg",
    subtitles: [],
  };
}

function cleanupRecorder() {
  const recorder = {
    calls: 0,
    cleanup: async () => {
      recorder.calls += 1;
    },
  };
  return recorder;
}

describe("fetch_video_ytdlp download gate", () => {
  it("skips yt-dlp when auto-download is off for the source", async () => {
    const { runtime, videoDownloads, prefsSources } = setup(false);

    await expect(
      runFetchVideoYtdlp("yt1", {}, undefined, runtime),
    ).resolves.toBeUndefined();
    expect(videoDownloads).toEqual([]);
    expect(prefsSources).toContain("youtube");
  });

  it("settles a video over the size limit as a skip instead of retrying it", async () => {
    const { runtime, capturedDownloads } = setup(true, videoSave, {
      video: { ok: false, reason: "oversized", limitMb: 100 },
    });

    const [run] = await Promise.allSettled([
      runFetchVideoYtdlp("yt1", {}, undefined, runtime),
    ]);
    if (run.status !== "rejected") throw new Error("expected a failure");
    const { status, lastError } = classifyError(run.reason, {
      attempts: 0,
      maxAttempts: 3,
    });
    expect(status).toBe("dead");
    expect(isTerminalTaskError(lastError)).toBe(true);
    expect(skippedAtSizeLimit(lastError)).toBe(100);
    expect(capturedDownloads).toEqual([]);
  });

  it("drops the size limit for a video you ask for", async () => {
    const { runtime, videoDownloads } = setup(true);
    await expect(
      runFetchVideoYtdlp(
        "yt1",
        { requested: true, priority: "interactive" },
        undefined,
        runtime,
      ),
    ).rejects.toThrow("no video produced");
    expect(videoDownloads).toMatchObject([{ anySize: true }]);
  });

  it("downloads when you request it, even with auto-download off", async () => {
    const { runtime, videoDownloads } = setup(false);

    await expect(
      runFetchVideoYtdlp("yt1", { requested: true }, undefined, runtime),
    ).rejects.toThrow(TransientError);
    expect(videoDownloads).toHaveLength(1);
  });

  it("ignores the gates for a download set up in the Download dialog", async () => {
    const webSave: VideoDownloadSave = {
      ...videoSave,
      source: "web",
      url: "https://vimeo.com/1",
      mediaType: "link",
      rawJson: null,
    };
    const { runtime, videoDownloads } = setup(false, webSave);

    await expect(
      runFetchVideoYtdlp("v1", { download: request() }, undefined, runtime),
    ).rejects.toThrow(TransientError);
    expect(videoDownloads).toContainEqual(
      expect.objectContaining({
        url: "https://vimeo.com/1",
        request: request(),
      }),
    );
  });

  it("downloads automatically when auto-download is on", async () => {
    const { runtime, videoDownloads } = setup(true);

    await expect(
      runFetchVideoYtdlp("yt1", {}, undefined, runtime),
    ).rejects.toThrow(TransientError);
    expect(videoDownloads).toHaveLength(1);
  });
});

describe("fetch_video_ytdlp requested downloads", () => {
  it("recomputes the save size after a video is downloaded onto an existing save", async () => {
    const posterSize = 2560;
    const subtitleSize = 400;
    const saved: VideoDownloadSave = {
      ...videoSave,
      files: [
        {
          kind: "poster",
          path: "poster.jpg",
          sha256: "poster",
          size: posterSize,
        },
        {
          kind: "subtitle",
          path: "captions.vtt",
          sha256: "captions",
          size: subtitleSize,
        },
      ],
    };
    const path = await producedFile("yt1.mp4");
    const video = Buffer.alloc(10_240, 7);
    await writeFile(path, video);
    const posterPath = await producedFile("thumb.gif");
    const poster = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      "base64",
    );
    await writeFile(posterPath, poster);
    const { runtime, persisted } = setup(false, saved, {
      video: {
        ok: true,
        items: [
          {
            path,
            mimeType: "video/mp4",
            size: video.byteLength,
            infoJson: { width: 1280, height: 720 },
            posterPath,
            posterMimeType: "image/gif",
            subtitles: [],
          },
        ],
        cleanup: cleanupRecorder().cleanup,
      },
    });

    await runFetchVideoYtdlp("yt1", { requested: true }, undefined, runtime);

    const [, patch, opts] = persisted[0] ?? [];
    expect(patch?.fileSize).toBe(
      subtitleSize + video.byteLength + poster.byteLength,
    );
    /** The video reaches the Library by path, so a long download is never read into memory. */
    const written = opts?.newFiles?.find((file) => file.kind === "video");
    expect(written).toMatchObject({ sourcePath: path, size: video.byteLength });
    expect(written?.bytes).toBeUndefined();
  });

  it("stores Instagram platform covers beside their matching carousel videos", async () => {
    const gifBytes = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      "base64",
    );
    const instagramSave: VideoDownloadSave = {
      ...videoSave,
      source: "instagram",
      url: "https://www.instagram.com/p/carousel/",
      rawJson: storedAsRawJson({
        capture: {
          media: [
            { type: "image", url: "https://cdn.test/image.jpg" },
            {
              type: "video",
              url: "https://cdn.test/first.mp4",
              posterUrl: "https://cdn.test/first-cover.jpg",
            },
            {
              type: "video",
              url: "https://cdn.test/second.mp4",
              posterUrl: "https://cdn.test/second-cover.jpg",
            },
          ],
        },
      }),
    };
    const secondGifBytes = Buffer.concat([gifBytes, Buffer.from([0])]);
    const firstVideo = await producedFile("first.mp4");
    const secondVideo = await producedFile("second.mp4");
    const firstPoster = await producedFile("first.jpg");
    const secondPoster = await producedFile("second.jpg");
    await writeFile(firstPoster, gifBytes);
    await writeFile(secondPoster, secondGifBytes);
    const { runtime, videoDownloads, persisted } = setup(false, instagramSave, {
      video: {
        ok: true,
        items: [
          downloadedVideoItem(firstVideo, firstPoster, 1080),
          downloadedVideoItem(secondVideo, secondPoster, 1080),
        ],
        cleanup: cleanupRecorder().cleanup,
      },
    });

    await runFetchVideoYtdlp("ig1", { requested: true }, undefined, runtime);

    expect(videoDownloads[0]).toEqual(
      expect.objectContaining({ allowPlaylist: true, expectedCount: 2 }),
    );
    const [, , opts] = persisted[0] ?? [];
    expect(opts?.newFiles).toEqual([
      expect.objectContaining({ kind: "video", filename: "video-1.mp4" }),
      expect.objectContaining({
        kind: "poster",
        filename: "poster-1.jpg",
        bytes: gifBytes,
        sourceUrl: "https://cdn.test/first-cover.jpg",
      }),
      expect.objectContaining({ kind: "video", filename: "video-2.mp4" }),
      expect.objectContaining({
        kind: "poster",
        filename: "poster-2.jpg",
        bytes: secondGifBytes,
        sourceUrl: "https://cdn.test/second-cover.jpg",
      }),
    ]);
  });

  it("stores audio as an audio file and an audio save", async () => {
    const linkSave: VideoDownloadSave = { ...videoSave, mediaType: "link" };
    const path = await producedFile("yt1.mp3");
    const cleanup = cleanupRecorder();
    const { runtime, persisted } = setup(false, linkSave, {
      video: {
        ok: true,
        items: [
          {
            path,
            mimeType: "audio/mpeg",
            size: 5,
            infoJson: null,
            posterPath: null,
            posterMimeType: null,
            subtitles: [],
          },
        ],
        cleanup: cleanup.cleanup,
      },
    });

    await runFetchVideoYtdlp(
      "yt1",
      { download: request({ mode: "audio" }) },
      undefined,
      runtime,
    );

    const [, patch, opts] = persisted[0] ?? [];
    expect(patch).toEqual({ mediaType: "audio", fileSize: 5 });
    expect(opts?.replaceFilesWithKind).toEqual(["audio"]);
    expect(opts?.newFiles).toEqual([
      expect.objectContaining({
        kind: "audio",
        filename: "audio.mp3",
        mimeType: "audio/mpeg",
      }),
    ]);
    expect(cleanup.calls).toBeGreaterThan(0);
  });

  it("adds a clip beside a video that is already saved", async () => {
    const saved: VideoDownloadSave = {
      ...videoSave,
      files: [
        { kind: "video", path: "video.mp4", sha256: "a", size: 10 },
        { kind: "poster", path: "poster.jpg", sha256: "b", size: 4 },
      ],
    };
    const path = await producedFile("yt1.mp4");
    const { runtime, persisted } = setup(false, saved, {
      video: {
        ok: true,
        items: [
          {
            path,
            mimeType: "video/mp4",
            size: 5,
            infoJson: { width: 1920, height: 1080 },
            posterPath: null,
            posterMimeType: null,
            subtitles: [],
          },
        ],
        cleanup: cleanupRecorder().cleanup,
      },
    });

    await runFetchVideoYtdlp(
      "yt1",
      { download: request({ range: { start: 10.4, end: 19.2 } }) },
      undefined,
      runtime,
    );

    const [, , opts] = persisted[0] ?? [];
    expect(opts?.replaceFilesWithKind).toEqual([]);
    expect(opts?.newFiles).toEqual([
      expect.objectContaining({ kind: "video", filename: "clip-10-20.mp4" }),
    ]);
  });

  it("stores a GIF as an image beside the saved video", async () => {
    const saved: VideoDownloadSave = {
      ...videoSave,
      files: [
        { kind: "video", path: "video.mp4", sha256: "a", size: 10 },
        { kind: "poster", path: "poster.jpg", sha256: "b", size: 4 },
      ],
    };
    const path = await producedFile("yt1.mp4");
    const gif = await producedFile("transcoded.gif");
    await writeFile(
      gif,
      Buffer.from(
        "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        "base64",
      ),
    );
    const { runtime, persisted } = setup(false, saved, {
      video: {
        ok: true,
        items: [
          {
            path,
            mimeType: "video/mp4",
            size: 5,
            infoJson: null,
            posterPath: null,
            posterMimeType: null,
            subtitles: [],
          },
        ],
        cleanup: cleanupRecorder().cleanup,
      },
    });
    const convertedCleanup = cleanupRecorder();
    runtime.transcodeItems = async ({ items }) => ({
      items: items.map((item) => ({
        ...item,
        path: gif,
        mimeType: "image/gif",
      })),
      cleanup: convertedCleanup.cleanup,
    });

    await runFetchVideoYtdlp(
      "yt1",
      {
        download: request({ container: "gif", range: { start: 4, end: 9 } }),
      },
      undefined,
      runtime,
    );

    const [, patch, opts] = persisted[0] ?? [];
    expect(patch?.mediaType).toBeUndefined();
    expect(opts?.replaceFilesWithKind).toEqual([]);
    expect(opts?.newFiles).toEqual([
      expect.objectContaining({
        kind: "image",
        filename: "clip-4-9.gif",
        mimeType: "image/gif",
        width: 1,
        height: 1,
      }),
    ]);
    expect(convertedCleanup.calls).toBeGreaterThan(0);
  });

  it("writes a transcript from captions", async () => {
    const { runtime, captionDownloads, persisted } = setup(false, videoSave, {
      captions: {
        subtitle: {
          path: "/tmp/yt1.en.vtt",
          filename: "subtitle.en.vtt",
          mimeType: "text/vtt",
        },
        text: "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello there\n",
        infoJson: null,
        posterPath: null,
        posterMimeType: null,
        cleanup: cleanupRecorder().cleanup,
      },
    });

    await runFetchVideoYtdlp(
      "yt1",
      { download: request({ mode: "transcript", subtitleLang: "en" }) },
      undefined,
      runtime,
    );

    expect(captionDownloads).toContainEqual(
      expect.objectContaining({ lang: "en" }),
    );
    const [, patch, opts] = persisted[0] ?? [];
    const captionText =
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello there\n";
    expect(patch).toEqual({
      transcript: "0:01 Hello there",
      transcriptModel: "captions",
      mediaType: "text",
      fileSize:
        Buffer.byteLength("0:01 Hello there\n") +
        Buffer.byteLength(captionText),
    });
    expect(opts?.newFiles?.map((file) => file.filename)).toEqual([
      "transcript.txt",
      "subtitle.en.vtt",
    ]);
  });

  it("stops retrying when a link has no captions", async () => {
    const { runtime } = setup(false);
    await expect(
      runFetchVideoYtdlp(
        "yt1",
        { download: request({ mode: "transcript" }) },
        undefined,
        runtime,
      ),
    ).rejects.toThrow(TerminalError);
  });
});

const threadsSave: VideoDownloadSave = {
  source: "threads",
  url: "https://www.threads.com/@maker/post/DgSkLGaHdd3",
  accountId: null,
  author: null,
  mediaType: "video",
  files: [{ kind: "poster", path: "poster.jpg", sha256: "p", size: 4 }],
  rawJson: storedAsRawJson({
    capture: {
      media: [
        {
          type: "video",
          url: "https://scontent.cdninstagram.com/o1/v/t2/clip.mp4?oh=sig",
          posterUrl: "https://scontent.cdninstagram.com/v/poster.jpg",
        },
      ],
    },
  }),
};

async function capturedVideo(): Promise<CapturedDownload> {
  const path = await producedFile("video-0.mp4");
  return {
    ok: true,
    items: [
      {
        path,
        mimeType: "video/mp4",
        size: 5,
        infoJson: null,
        posterPath: null,
        posterMimeType: null,
        subtitles: [],
      },
    ],
    cleanup: cleanupRecorder().cleanup,
  };
}

describe("fetch_video_ytdlp captured video links", () => {
  it("downloads a Threads video from its Capture without asking yt-dlp", async () => {
    const { runtime, videoDownloads, capturedDownloads, persisted } = setup(
      false,
      threadsSave,
      { captured: await capturedVideo() },
    );

    await runFetchVideoYtdlp("t1", { requested: true }, undefined, runtime);

    expect(videoDownloads).toEqual([]);
    expect(capturedDownloads).toEqual([
      expect.objectContaining({ rawJson: threadsSave.rawJson }),
    ]);
    const [saveId, patch, opts] = persisted[0] ?? [];
    expect(saveId).toBe("t1");
    expect(patch?.mediaType).toBe("video");
    expect(opts?.replaceFilesWithKind).toEqual(["video", "poster"]);
    expect(opts?.newFiles).toContainEqual(
      expect.objectContaining({ kind: "video", filename: "video-1.mp4" }),
    );
  });

  it("downloads a Threads video set up in the Download dialog from its Capture", async () => {
    const { runtime, videoDownloads, persisted } = setup(false, threadsSave, {
      captured: await capturedVideo(),
    });

    await runFetchVideoYtdlp(
      "t1",
      { download: request({ container: "mp4" }) },
      undefined,
      runtime,
    );

    expect(videoDownloads).toEqual([]);
    expect(persisted[0]?.[2]?.newFiles).toContainEqual(
      expect.objectContaining({ kind: "video" }),
    );
  });

  it("stops retrying when the captured link has expired", async () => {
    const { runtime, videoDownloads } = setup(false, threadsSave, {
      captured: { ok: false, reason: "permanent" },
    });

    await expect(
      runFetchVideoYtdlp("t1", { requested: true }, undefined, runtime),
    ).rejects.toThrow(TerminalError);
    expect(videoDownloads).toEqual([]);
  });

  it("retries when the captured link is briefly unreachable", async () => {
    const { runtime } = setup(false, threadsSave, {
      captured: { ok: false, reason: "transient" },
    });

    await expect(
      runFetchVideoYtdlp("t1", { requested: true }, undefined, runtime),
    ).rejects.toThrow(TransientError);
  });

  it("fails a Threads audio download at once, since yt-dlp can't read Threads", async () => {
    const { runtime, videoDownloads, capturedDownloads } = setup(
      false,
      threadsSave,
    );

    await expect(
      runFetchVideoYtdlp(
        "t1",
        { download: request({ mode: "audio" }) },
        undefined,
        runtime,
      ),
    ).rejects.toThrow(TerminalError);
    expect(videoDownloads).toEqual([]);
    expect(capturedDownloads).toEqual([]);
  });

  it("downloads a Pinterest video from its Capture", async () => {
    const pinterestSave: VideoDownloadSave = {
      ...threadsSave,
      source: "pinterest",
      url: "https://www.pinterest.com/pin/1",
      rawJson: storedAsRawJson({
        capture: {
          media: [
            {
              type: "video",
              url: "https://v1.pinimg.com/videos/clip.mp4",
              posterUrl: "https://i.pinimg.com/poster.jpg",
            },
          ],
        },
      }),
    };
    const { runtime, videoDownloads, capturedDownloads, persisted } = setup(
      false,
      pinterestSave,
      { captured: await capturedVideo() },
    );

    await runFetchVideoYtdlp("p1", { requested: true }, undefined, runtime);

    expect(videoDownloads).toEqual([]);
    expect(capturedDownloads).toEqual([
      expect.objectContaining({ rawJson: pinterestSave.rawJson }),
    ]);
    expect(persisted[0]?.[2]?.newFiles).toContainEqual(
      expect.objectContaining({ kind: "video" }),
    );
  });

  it.each([
    ["the full video", request()],
    ["audio", request({ mode: "audio" })],
    ["a section", request({ range: { start: 1, end: 5 } })],
  ])(
    "sends a Download dialog request for %s of a pin to yt-dlp",
    async (_label, download) => {
      const { runtime, videoDownloads, capturedDownloads } = setup(false, {
        ...threadsSave,
        source: "pinterest",
        url: "https://www.pinterest.com/pin/1",
      });

      await expect(
        runFetchVideoYtdlp("p1", { download }, undefined, runtime),
      ).rejects.toThrow(TransientError);
      expect(videoDownloads).toEqual([
        expect.objectContaining({
          url: "https://www.pinterest.com/pin/1",
          request: download,
        }),
      ]);
      expect(capturedDownloads).toEqual([]);
    },
  );

  it("doesn't blame a size limit when a captured video is too big without one", async () => {
    const { runtime } = setup(false, threadsSave, {
      captured: { ok: false, reason: "oversized" },
    });

    const [run] = await Promise.allSettled([
      runFetchVideoYtdlp(
        "t1",
        { requested: true, priority: "interactive" },
        undefined,
        runtime,
      ),
    ]);
    if (run.status !== "rejected") throw new Error("expected a failure");
    const { lastError } = classifyError(run.reason, {
      attempts: 0,
      maxAttempts: 3,
    });
    expect(isTerminalTaskError(lastError)).toBe(true);
    expect(skippedAtSizeLimit(lastError)).toBeNull();
  });

  it("settles a captured video over the size limit as a skip", async () => {
    const { runtime, capturedDownloads } = setup(true, threadsSave, {
      captured: { ok: false, reason: "oversized" },
    });

    const [run] = await Promise.allSettled([
      runFetchVideoYtdlp("t1", {}, undefined, runtime),
    ]);
    if (run.status !== "rejected") throw new Error("expected a failure");
    const { status, lastError } = classifyError(run.reason, {
      attempts: 0,
      maxAttempts: 3,
    });
    expect(status).toBe("dead");
    expect(isTerminalTaskError(lastError)).toBe(true);
    expect(skippedAtSizeLimit(lastError)).not.toBeNull();
    expect(capturedDownloads).toHaveLength(1);
  });

  it("caps a captured download at the source's size limit", async () => {
    const { runtime, capturedDownloads } = setup(true, threadsSave, {
      captured: { ok: false, reason: "transient" },
    });

    await expect(
      runFetchVideoYtdlp("t1", {}, undefined, runtime),
    ).rejects.toThrow(TransientError);
    expect(capturedDownloads).toEqual([
      expect.objectContaining({
        maxBytes: DEFAULT_VIDEO_DOWNLOAD.maxFileSizeMb! * 1024 * 1024,
      }),
    ]);
  });

  it("drops the size limit from a captured download you ask for", async () => {
    const { runtime, capturedDownloads } = setup(false, threadsSave, {
      captured: await capturedVideo(),
    });

    await runFetchVideoYtdlp(
      "t1",
      { requested: true, priority: "interactive" },
      undefined,
      runtime,
    );
    expect(capturedDownloads).toEqual([
      expect.not.objectContaining({ maxBytes: expect.anything() }),
    ]);
  });

  it("asks yt-dlp for a Threads post's upstream link when the Capture has no video file", async () => {
    const linked: VideoDownloadSave = {
      ...threadsSave,
      rawJson: storedAsRawJson({
        capture: {
          upstream: {
            url: "https://www.youtube.com/watch?v=up1",
            host: "www.youtube.com",
          },
          media: [
            { type: "video", url: "https://www.youtube.com/watch?v=up1" },
          ],
        },
      }),
    };
    const { runtime, videoDownloads } = setup(false, linked, {
      captured: { ok: false, reason: "none" },
    });

    await expect(
      runFetchVideoYtdlp("t1", { requested: true }, undefined, runtime),
    ).rejects.toThrow(TransientError);
    expect(videoDownloads).toEqual([
      expect.objectContaining({ url: "https://www.youtube.com/watch?v=up1" }),
    ]);
  });
});

describe("fetch_video_ytdlp unsupported links", () => {
  const webSave: VideoDownloadSave = {
    ...videoSave,
    source: "web",
    url: "https://example.com/post",
    rawJson: storedAsRawJson({
      capture: {
        media: [{ type: "video", url: "https://cdn.example.com/clip.mp4" }],
      },
    }),
  };

  it("falls back to the captured video when yt-dlp can't read the link", async () => {
    const { runtime, videoDownloads, capturedDownloads, persisted } = setup(
      false,
      webSave,
      {
        video: { ok: false, reason: "unsupported" },
        captured: await capturedVideo(),
      },
    );

    await runFetchVideoYtdlp("w1", { requested: true }, undefined, runtime);

    expect(videoDownloads).toHaveLength(1);
    expect(capturedDownloads).toHaveLength(1);
    expect(persisted[0]?.[2]?.newFiles).toContainEqual(
      expect.objectContaining({ kind: "video" }),
    );
  });

  it("fails without retrying when yt-dlp can't read the link and the Capture has no video file", async () => {
    const { runtime } = setup(false, webSave, {
      video: { ok: false, reason: "unsupported" },
      captured: { ok: false, reason: "permanent" },
    });

    await expect(
      runFetchVideoYtdlp("w1", { requested: true }, undefined, runtime),
    ).rejects.toThrow(TerminalError);
  });

  it("leaves the captured video alone when yt-dlp fails for another reason", async () => {
    const { runtime, capturedDownloads } = setup(false, webSave, {
      video: { ok: false, reason: "failed" },
    });

    await expect(
      runFetchVideoYtdlp("w1", { requested: true }, undefined, runtime),
    ).rejects.toThrow(TransientError);
    expect(capturedDownloads).toEqual([]);
  });

  it("fails a section download of an unsupported link without fetching the whole file", async () => {
    const { runtime, capturedDownloads } = setup(false, webSave, {
      video: { ok: false, reason: "unsupported" },
    });

    await expect(
      runFetchVideoYtdlp(
        "w1",
        { download: request({ range: { start: 1, end: 3 } }) },
        undefined,
        runtime,
      ),
    ).rejects.toThrow(TerminalError);
    expect(capturedDownloads).toEqual([]);
  });
});
