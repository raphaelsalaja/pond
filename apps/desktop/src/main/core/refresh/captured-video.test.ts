import { readFile, stat } from "node:fs/promises";
import type { CaptureMedia } from "@pond/schema/raw";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import { describe, expect, it } from "vitest";
import type { MediaFetcher } from "../../lib/download-transfer";
import { downloadCapturedVideos } from "./captured-video";

const FIRST = "https://scontent.cdninstagram.com/o1/v/t2/first.mp4?oh=sig";
const SECOND = "https://scontent.cdninstagram.com/o1/v/t2/second?oh=sig";

function rawJsonWith(media: Array<CaptureMedia>) {
  return storedAsRawJson({ capture: { media } });
}

/** Serves fixed responses by URL and records what was asked for. */
function cdn(
  routes: Record<string, { status?: number; type?: string; body?: string }>,
) {
  const requested: Array<string> = [];
  const fetcher: MediaFetcher = async (url) => {
    requested.push(url);
    const route = routes[url];
    if (!route) return new Response(null, { status: 404 });
    return new Response(route.body ?? "", {
      status: route.status ?? 200,
      headers: route.type ? { "content-type": route.type } : {},
    });
  };
  return { fetcher, requested };
}

const droppedConnection: MediaFetcher = async () => {
  throw new TypeError("fetch failed");
};

describe("downloadCapturedVideos", () => {
  it("downloads every captured video in Capture order and cleans up after", async () => {
    const { fetcher, requested } = cdn({
      [FIRST]: { type: "video/mp4", body: "first" },
      [SECOND]: { type: "video/webm; codecs=vp9", body: "second clip" },
    });

    const result = await downloadCapturedVideos({
      rawJson: rawJsonWith([
        { type: "image", url: "https://scontent.cdninstagram.com/still.jpg" },
        { type: "video", url: FIRST },
        { type: "video", url: SECOND },
      ]),
      fetcher,
    });

    expect(requested).toEqual([FIRST, SECOND]);
    if (!result.ok) throw new Error(`expected videos, got ${result.reason}`);
    expect(result.items.map((item) => item.mimeType)).toEqual([
      "video/mp4",
      "video/webm",
    ]);
    expect(result.items.map((item) => item.size)).toEqual([5, 11]);
    expect(result.items[1]?.path).toMatch(/video-1\.webm$/);
    const [first] = result.items;
    if (!first) throw new Error("expected a first video");
    expect(await readFile(first.path, "utf8")).toBe("first");

    await result.cleanup();
    await expect(stat(first.path)).rejects.toThrow();
  });

  it("reports no video when the Capture holds none", async () => {
    const { fetcher, requested } = cdn({});

    await expect(
      downloadCapturedVideos({
        rawJson: rawJsonWith([
          { type: "image", url: "https://scontent.cdninstagram.com/a.jpg" },
        ]),
        fetcher,
      }),
    ).resolves.toEqual({ ok: false, reason: "none" });
    await expect(
      downloadCapturedVideos({ rawJson: null, fetcher }),
    ).resolves.toEqual({ ok: false, reason: "none" });
    expect(requested).toEqual([]);
  });

  it("treats a poster stored under the video entry as no video", async () => {
    const { fetcher } = cdn({ [FIRST]: { type: "image/jpeg", body: "jpg" } });

    await expect(
      downloadCapturedVideos({
        rawJson: rawJsonWith([{ type: "video", url: FIRST }]),
        fetcher,
      }),
    ).resolves.toEqual({ ok: false, reason: "permanent" });
  });

  it("calls an expired signed link permanent and a server error transient", async () => {
    const expired = cdn({ [FIRST]: { status: 403 } });
    const busy = cdn({ [FIRST]: { status: 503 } });
    const rawJson = rawJsonWith([{ type: "video", url: FIRST }]);

    await expect(
      downloadCapturedVideos({ rawJson, fetcher: expired.fetcher }),
    ).resolves.toEqual({ ok: false, reason: "permanent" });
    await expect(
      downloadCapturedVideos({ rawJson, fetcher: busy.fetcher }),
    ).resolves.toEqual({ ok: false, reason: "transient" });
  });

  it("gives up on the whole post when one of its videos is missing", async () => {
    const { fetcher } = cdn({
      [FIRST]: { type: "video/mp4", body: "first" },
      [SECOND]: { status: 429 },
    });

    await expect(
      downloadCapturedVideos({
        rawJson: rawJsonWith([
          { type: "video", url: FIRST },
          { type: "video", url: SECOND },
        ]),
        fetcher,
      }),
    ).resolves.toEqual({ ok: false, reason: "transient" });
  });

  it("calls a dropped connection transient", async () => {
    await expect(
      downloadCapturedVideos({
        rawJson: rawJsonWith([{ type: "video", url: FIRST }]),
        fetcher: droppedConnection,
      }),
    ).resolves.toEqual({ ok: false, reason: "transient" });
  });
});
