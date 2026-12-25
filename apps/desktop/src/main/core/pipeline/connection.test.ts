import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_VIDEO_DOWNLOAD } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import { net } from "electron";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { fetchDownload } from "../../lib/download-transfer";
import { lostConnectionSince } from "./connection";
import { fetchHtml } from "./extractors/sources/web-fetch";
import { runArchivePage } from "./workers/archive-page";
import { runFetchVideoYtdlp } from "./workers/fetch-video-ytdlp";
import type { VideoDownloadSave } from "./workers/fetch-video-ytdlp";

const signal = new AbortController().signal;
const source: Source = "youtube";

const notFound = async () => new Response("missing", { status: 404 });

async function page(url: string): Promise<void> {
  await expect(fetchHtml(url, notFound)).rejects.toThrow("404");
}

async function archive(url: string): Promise<void> {
  await runArchivePage(
    "save",
    {},
    { signal },
    {
      readSave: async () => ({ source: "web", url, files: [], rawJson: null }),
      autoArchive: async () => true,
      isOnline: () => false,
      uncountTry: async () => {},
      crawlSite: async () => ({
        pages: [{ url, title: "Page" }],
        warc: { path: "archive.warc", size: 4 },
        authWalled: false,
        cleanup: async () => {},
      }),
      persistArchive: async () => {},
    },
  );
}

async function video(url: string): Promise<void> {
  const save: VideoDownloadSave = {
    source,
    url,
    accountId: null,
    author: null,
    mediaType: "video",
    files: [],
    rawJson: storedAsRawJson({ capture: { media: [{ type: "video", url }] } }),
  };
  await runFetchVideoYtdlp("save", {}, undefined, {
    readSave: async () => save,
    getVideoDownloadPrefs: async () => ({
      ...DEFAULT_VIDEO_DOWNLOAD,
      autoDownload: true,
    }),
    downloadVideo: async () => ({
      ok: true,
      items: [],
      cleanup: async () => {},
    }),
    downloadCapturedVideos: async () => ({ ok: false, reason: "none" }),
    downloadCaptions: async () => null,
    isAutoVideoBlockedByStorageGuard: () => false,
    persistSave: async () => null,
    transcodeItems: async () => ({ items: [], cleanup: async () => {} }),
  });
}

async function media(url: string): Promise<void> {
  await fetchDownload({
    url,
    destination: join(tmpdir(), "pond-connection-test"),
    fileIndex: 1,
    fileCount: 1,
    maxBytes: 1024,
    fetcher: notFound,
  });
}

const downloads = [
  ["page", page],
  ["media file", media],
  ["archive", archive],
  ["video", video],
] as const;

/** Whether a failure right now would be blamed on the connection. */
const blamesConnection = () => lostConnectionSince(Date.now());

describe("a system that reports no connection", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  beforeEach(() => {
    Object.assign(net, { isOnline: () => true });
    blamesConnection();
    Object.assign(net, { isOnline: () => false });
    expect(blamesConnection()).toBe(true);
    vi.setSystemTime(Date.now() + 1000);
  });

  afterAll(() => {
    vi.useRealTimers();
    Object.assign(net, { isOnline: () => true });
  });

  it.each(downloads)("is wrong once a %s is answered", async (_, download) => {
    await download("https://www.youtube.com/watch?v=abc");
    expect(blamesConnection()).toBe(false);
  });

  it.each([
    "http://localhost:3000/",
    "http://127.0.0.1:8080/",
    "http://[::1]/",
    "http://192.168.1.4/",
    "http://172.20.0.2/",
    "http://nas.local/",
    "http://printer/",
  ])("is believed after an answer from %s", async (url) => {
    await page(url);
    await archive(url);
    expect(blamesConnection()).toBe(true);
  });

  it.each(["https://10.com.example/", "http://172.32.0.1/", "http://1.1.1.1/"])(
    "is wrong once %s answers",
    async (url) => {
      await page(url);
      expect(blamesConnection()).toBe(false);
    },
  );
});
