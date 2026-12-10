import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DownloadActivityUpdate } from "@shared/download-activity";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { DownloadSizeError, fetchDownload } from "./download-transfer";

/** Captured before any test fakes timers, so `advance` can wait for real file writes. */
const realSetTimeout = globalThis.setTimeout;

/**
 * Downloads write each chunk to disk, which fake timers can't wait for. Stepping the clock
 * and pausing for real I/O between steps keeps the idle timer from firing mid-write.
 */
async function advance(ms: number): Promise<void> {
  let left = ms;
  while (left > 0) {
    const step = Math.min(1000, left);
    await vi.advanceTimersByTimeAsync(step);
    left -= step;
    await new Promise((resolve) => {
      realSetTimeout(resolve, 5);
    });
  }
}

let dir: string;
let destination: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pond-download-transfer-"));
  destination = join(dir, "download");
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

describe("observed download transfers", () => {
  it("keeps receiving a slow response while bytes arrive", async () => {
    vi.useFakeTimers();
    const download = fetchDownload({
      destination,
      url: "https://media.example/image",
      fileIndex: 1,
      fileCount: 1,
      maxBytes: 10,
      fetcher: async (_url, options) =>
        timedResponse(options?.signal, { chunks: 3, close: true }),
    });

    await advance(60_000);

    const { file } = await download;
    expect(file?.size).toBe(3);
    expect(await readFile(destination)).toEqual(Buffer.from([1, 1, 1]));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out when a response stops sending bytes", async () => {
    vi.useFakeTimers();
    const updates: Array<DownloadActivityUpdate> = [];
    const download = fetchDownload({
      destination,
      url: "https://media.example/image",
      fileIndex: 1,
      fileCount: 1,
      maxBytes: 10,
      reportActivity: (update) => updates.push(update),
      fetcher: async (_url, options) =>
        timedResponse(options?.signal, { chunks: 1, close: false }),
    });
    const rejected = expect(download).rejects.toMatchObject({
      name: "TimeoutError",
    });

    await advance(49_999);
    expect(updates.at(-1)?.transfer?.state).toBe("receiving");
    await advance(1);

    await rejected;
    expect(updates.at(-1)?.transfer?.state).toBe("failed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a response while waiting for the next byte", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const download = fetchDownload({
      destination,
      url: "https://media.example/image",
      fileIndex: 1,
      fileCount: 1,
      maxBytes: 10,
      signal: controller.signal,
      fetcher: async (_url, options) =>
        timedResponse(options?.signal, { chunks: 1, close: false }),
    });
    const rejected = expect(download).rejects.toMatchObject({
      name: "AbortError",
    });

    await advance(20_000);
    controller.abort();

    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports actual response and bytes without exposing URL credentials or query tokens", async () => {
    const updates: Array<DownloadActivityUpdate> = [];
    const result = await fetchDownload({
      destination,
      url: "https://user:password@media.example/video.mp4?token=secret#fragment",
      fileIndex: 2,
      fileCount: 3,
      maxBytes: 20,
      reportActivity: (update) => updates.push(update),
      fetcher: async (_url, options) => {
        expect(options?.method).toBe("GET");
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-length": "3", "content-type": "video/mp4" },
        });
      },
    });
    expect(result.file).toEqual({
      path: destination,
      size: 3,
      sha256: createHash("sha256")
        .update(Buffer.from([1, 2, 3]))
        .digest("hex"),
    });
    expect(await readFile(destination)).toEqual(Buffer.from([1, 2, 3]));
    expect(updates[0]?.phase).toBe("requesting");
    expect(updates.at(-1)?.transfer).toMatchObject({
      state: "completed",
      fileIndex: 2,
      fileCount: 3,
      receivedBytes: 3,
      totalBytes: 3,
      request: {
        method: "GET",
        host: "media.example",
        status: 200,
        contentType: "video/mp4",
      },
    });
    expect(JSON.stringify(updates)).not.toMatch(
      /password|token|secret|fragment|video\.mp4/,
    );
    expect(updates.some((update) => update.phase === "receiving")).toBe(true);
  });

  it("cancels an oversized unbounded stream as soon as the cap is crossed", async () => {
    let cancelled = false;
    const updates: Array<DownloadActivityUpdate> = [];
    await expect(
      fetchDownload({
        destination,
        url: "https://media.example/image",
        fileIndex: 1,
        fileCount: 1,
        maxBytes: 100,
        imageMaxBytes: 2,
        reportActivity: (update) => updates.push(update),
        fetcher: async () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.enqueue(new Uint8Array(3));
              },
              cancel() {
                cancelled = true;
              },
            }),
            { headers: { "content-type": "image/png" } },
          ),
      }),
    ).rejects.toBeInstanceOf(DownloadSizeError);
    expect(cancelled).toBe(true);
    expect(await readdir(dir)).toEqual([]);
    expect(updates.at(-1)?.transfer?.state).toBe("failed");
  });

  it("does not present compressed content length as a decoded byte total", async () => {
    const updates: Array<DownloadActivityUpdate> = [];
    await fetchDownload({
      destination,
      url: "https://media.example/image",
      fileIndex: 1,
      fileCount: 1,
      maxBytes: 10,
      reportActivity: (update) => updates.push(update),
      fetcher: async () =>
        new Response(new Uint8Array(3), {
          headers: { "content-length": "2", "content-encoding": "gzip" },
        }),
    });
    expect(updates.at(-1)?.transfer?.totalBytes).toBeUndefined();
    expect(updates.at(-1)?.transfer?.receivedBytes).toBe(3);
  });

  it("propagates cancellation during a transfer and releases the body", async () => {
    const controller = new AbortController();
    let cancelled = false;
    await expect(
      fetchDownload({
        destination,
        url: "https://media.example/image",
        fileIndex: 1,
        fileCount: 1,
        maxBytes: 10,
        signal: controller.signal,
        fetcher: async () =>
          new Response(
            new ReadableStream({
              pull(stream) {
                stream.enqueue(new Uint8Array(1));
                controller.abort();
              },
              cancel() {
                cancelled = true;
              },
            }),
          ),
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toBe(true);
  });

  it("releases rejected HTTP responses without reporting downloaded bytes", async () => {
    let cancelled = false;
    const updates: Array<DownloadActivityUpdate> = [];
    const result = await fetchDownload({
      destination,
      url: "https://media.example/image",
      fileIndex: 1,
      fileCount: 1,
      maxBytes: 10,
      reportActivity: (update) => updates.push(update),
      fetcher: async () =>
        new Response(
          new ReadableStream({
            cancel() {
              cancelled = true;
            },
          }),
          { status: 429 },
        ),
    });
    expect(result.file).toBeNull();
    expect(await readdir(dir)).toEqual([]);
    expect(cancelled).toBe(true);
    expect(updates.at(-1)?.transfer).toMatchObject({
      state: "failed",
      request: { status: 429 },
    });
  });
  it("does not start a request that was already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    let requested = false;
    await expect(
      fetchDownload({
        destination,
        url: "https://media.example/image",
        fileIndex: 1,
        fileCount: 1,
        maxBytes: 10,
        signal: controller.signal,
        fetcher: async () => {
          requested = true;
          return new Response();
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(requested).toBe(false);
  });

  it("propagates body read failures and leaves a failed transfer", async () => {
    const updates: Array<DownloadActivityUpdate> = [];
    await expect(
      fetchDownload({
        destination,
        url: "https://media.example/image",
        fileIndex: 1,
        fileCount: 1,
        maxBytes: 10,
        reportActivity: (update) => updates.push(update),
        fetcher: async () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.error(new Error("connection lost"));
              },
            }),
          ),
      }),
    ).rejects.toThrow("connection lost");
    expect(updates.at(-1)?.transfer?.state).toBe("failed");
    expect(await readdir(dir)).toEqual([]);
  });

  describe("a large body", () => {
    const chunkBytes = 1024 * 1024;
    const chunks = 192;
    let largeDir = "";
    let peak = 0;
    let size: number | undefined;

    /**
     * Writing 192 MB takes a Windows CI runner seconds, so it happens once here.
     * A smaller body can't stand in: chunks awaiting collection reach 68 MB, so only a large one tells streaming from buffering.
     */
    beforeAll(async () => {
      largeDir = await mkdtemp(join(tmpdir(), "pond-download-large-"));
      const baseline = process.memoryUsage().arrayBuffers;
      let sent = 0;
      const result = await fetchDownload({
        destination: join(largeDir, "download"),
        url: "https://media.example/video.mp4",
        fileIndex: 1,
        fileCount: 1,
        maxBytes: chunkBytes * chunks,
        fetcher: async () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                peak = Math.max(
                  peak,
                  process.memoryUsage().arrayBuffers - baseline,
                );
                if (sent === chunks) {
                  controller.close();
                  return;
                }
                sent++;
                controller.enqueue(new Uint8Array(chunkBytes).fill(sent % 256));
              },
            }),
            { headers: { "content-type": "video/mp4" } },
          ),
      });
      size = result.file?.size;
    }, 30_000);

    afterAll(async () => {
      await rm(largeDir, { recursive: true, force: true });
    });

    it("streams it to disk without holding it in memory", () => {
      expect(size).toBe(chunkBytes * chunks);
      /** Buffering would keep all 192 MB live; streaming leaves only chunks awaiting collection. */
      expect(peak).toBeLessThan(128 * 1024 * 1024);
    });
  });
});

function noop() {}

function timedResponse(
  signal: AbortSignal | null | undefined,
  { chunks, close }: { chunks: number; close: boolean },
): Response {
  let cleanup: () => void = noop;
  return new Response(
    new ReadableStream({
      start(controller) {
        let sent = 0;
        const abort = () => {
          cleanup();
          controller.error(signal?.reason);
        };
        const timer = setInterval(() => {
          controller.enqueue(new Uint8Array([1]));
          sent++;
          if (sent === chunks) {
            clearInterval(timer);
            if (close) {
              cleanup();
              controller.close();
            }
          }
        }, 20_000);
        cleanup = () => {
          clearInterval(timer);
          signal?.removeEventListener("abort", abort);
        };
        signal?.addEventListener("abort", abort, { once: true });
      },
      cancel() {
        cleanup();
      },
    }),
  );
}
