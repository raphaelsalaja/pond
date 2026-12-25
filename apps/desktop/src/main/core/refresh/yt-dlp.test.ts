import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DEFAULT_VIDEO_DOWNLOAD } from "@pond/schema/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TASK_WATCHDOG_MS } from "../pipeline/task-timeouts";
import { downloadVideo } from "./yt-dlp";
import { runWithTimeout } from "./yt-dlp-process";

const LIMIT_MB = 1;
const LIMIT = LIMIT_MB * 1024 * 1024;
const URL = "https://x.com/pond/status/1";

interface Entry {
  id: string;
  /** Bytes the fake writes to disk, or `failed` for an entry yt-dlp can't read. */
  size: number | "failed";
  /** What yt-dlp expects before downloading; left out when it can't tell. */
  expected?: number;
}

const cleanups: Array<() => Promise<void>> = [];
const cookieDirs: Array<string> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  expect(cookieDirs.splice(0).filter((dir) => existsSync(dir))).toEqual([]);
});

function after(argv: ReadonlyArray<string>, flag: string): string {
  const value = argv[argv.indexOf(flag) + 1];
  if (!value) throw new Error(`no ${flag}`);
  return value;
}

/** Stands in for the yt-dlp binary: honors the size filters, writes files and prints what yt-dlp 2026.12.12 prints. */
function setup(entries: ReadonlyArray<Entry>) {
  const runs: Array<Array<string>> = [];
  const runtime = {
    ensureYtDlp: async () => {},
    binariesAvailable: () => ({ ytdlp: "yt-dlp", ffmpeg: "ffmpeg" }),
    getVideoDownloadPrefs: async () => ({
      ...DEFAULT_VIDEO_DOWNLOAD,
      maxFileSizeMb: LIMIT_MB,
    }),
    partitionForIngest: async () => "test",
    writeNetscapeCookies: async () => {
      const dir = await mkdtemp(join(tmpdir(), "pond-yt-dlp-test-"));
      /** `downloadVideo` owns this folder. Removing it here too would race its own cleanup, which Windows rejects with EPERM. */
      const cleanup = () => rm(dir, { recursive: true, force: true });
      cookieDirs.push(dir);
      return { path: join(dir, "cookies.txt"), count: 0, cleanup };
    },
    runYtDlp: async (_bin: string, argv: Array<string>) => {
      runs.push(argv);
      const mediaDir = dirname(after(argv, "-o"));
      const manifest = after(argv, "--print-to-file");
      const manifestPath = argv[argv.indexOf(manifest) + 1] ?? "";
      await mkdir(mediaDir, { recursive: true });
      const limited = argv.includes("--match-filters");
      const finished: Array<string> = [];
      let stdout = "";
      let code = 0;
      for (const entry of entries) {
        if (entry.size === "failed") {
          code = 1;
          continue;
        }
        if (limited && (entry.expected ?? 0) > LIMIT) {
          stdout += `[download] ${entry.id} does not pass filter (!filesize & filesize_approx<=?${LIMIT}) | (filesize<=${LIMIT}), skipping ..\n`;
          continue;
        }
        const path = join(mediaDir, `${entry.id}.mp4`);
        await writeFile(path, Buffer.alloc(entry.size));
        finished.push(path);
      }
      if (finished.length > 0) {
        await writeFile(manifestPath, `${finished.join("\n")}\n`);
      }
      return { code, stdout, stderr: code ? "ERROR: entry failed" : "" };
    },
  };
  const download = async (
    args: Partial<Parameters<typeof downloadVideo>[0]> = {},
  ) => {
    const result = await downloadVideo(
      {
        url: URL,
        source: "twitter",
        allowPlaylist: true,
        expectedCount: entries.length,
        ...args,
      },
      runtime,
    );
    if (result.ok) cleanups.push(result.cleanup);
    return result.ok ? result.items.map((item) => basename(item.path)) : result;
  };
  return { download, runs };
}

const OVERSIZED = { ok: false, reason: "oversized", limitMb: LIMIT_MB };
const FAILED = { ok: false, reason: "failed" };

describe("downloadVideo size limit", () => {
  it("reports a post whose videos are all over the limit, in one run", async () => {
    const { download, runs } = setup([
      { id: "a", size: 1, expected: LIMIT + 1 },
      { id: "b", size: 1, expected: LIMIT * 40 },
    ]);

    expect(await download()).toEqual(OVERSIZED);
    expect(runs).toHaveLength(1);
  });

  it("keeps the videos under the limit when others are over it", async () => {
    const { download } = setup([
      { id: "big", size: 1, expected: LIMIT + 1 },
      { id: "small", size: 10, expected: 10 },
    ]);

    expect(await download()).toEqual(["small.mp4"]);
  });

  it("checks a video of unknown size once it's on disk", async () => {
    expect(await setup([{ id: "a", size: LIMIT + 1 }]).download()).toEqual(
      OVERSIZED,
    );
    expect(await setup([{ id: "a", size: LIMIT }]).download()).toEqual([
      "a.mp4",
    ]);
  });

  it("retries a post when one of its videos fails", async () => {
    const { download } = setup([
      { id: "gone", size: "failed" },
      { id: "small", size: 10, expected: 10 },
    ]);

    expect(await download()).toEqual(FAILED);
  });

  it("reports the limit when only an extra link card fails", async () => {
    const { download } = setup([
      { id: "big", size: 1, expected: LIMIT + 1 },
      { id: "card", size: "failed" },
    ]);

    expect(await download({ expectedCount: 1 })).toEqual(OVERSIZED);
  });

  it("downloads any size when someone asks for the video", async () => {
    const { download } = setup([
      { id: "a", size: LIMIT + 1, expected: LIMIT + 1 },
    ]);

    expect(await download({ anySize: true })).toEqual(["a.mp4"]);
  });
});

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const PROGRESS = 'POND_PROGRESS:{"status":"downloading","received":1}';

/** A line yt-dlp prints and how long it stays silent afterwards. */
type Printed = [line: string, silentMs: number];

/** Writes a finished video, prints every line at once and exits 0. */
const PRINT_AND_EXIT = `
const { mkdirSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const [output, template, manifest] = process.argv.slice(1);
const video = join(dirname(template), "a.mp4");
mkdirSync(dirname(template), { recursive: true });
writeFileSync(video, "video");
writeFileSync(manifest, video);
process.stdout.write(output);
`;

/** Runs a real process under the real limits. The clock is fake, and moves on by each line's silence once the line is read. */
async function downloadFor(
  printed: ReadonlyArray<Printed>,
  options: { cancelAt?: number; cookies?: number } = {},
) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const { cancelAt = Infinity, cookies = 0 } = options;
  const controller = new AbortController();
  const startedAt = Date.now();
  const ranFor: Array<number> = [];
  const runYtDlp: typeof runWithTimeout = async (_bin, argv, ...limits) => {
    const [stallMs, signal, onLine, maxMs, stallMsAfter] = limits;
    const waiting = printed.map(([, silentMs]) => silentMs);
    const manifest = after(argv, "after_move:%(filepath)s");
    const output = `${printed.map(([line]) => line).join("\n")}\n`;
    const outcome = await runWithTimeout(
      process.execPath,
      ["-e", PRINT_AND_EXIT, output, after(argv, "-o"), manifest],
      stallMs,
      signal,
      (line) => {
        onLine?.(line);
        let left = waiting.shift() ?? 0;
        /** A run that was stopped has no timers left, so the clock stands at the moment it ended. */
        while (left > 0 && vi.getTimerCount() > 0) {
          vi.advanceTimersByTime(SECOND);
          left -= SECOND;
          if (Date.now() - startedAt >= cancelAt) controller.abort();
        }
      },
      maxMs,
      stallMsAfter,
    );
    ranFor.push(Date.now() - startedAt);
    return outcome;
  };
  const result = await downloadVideo(
    {
      url: "https://www.youtube.com/watch?v=a",
      source: "youtube",
      signal: controller.signal,
      reportActivity: () => {},
    },
    {
      ensureYtDlp: async () => {},
      binariesAvailable: () => ({ ytdlp: "yt-dlp", ffmpeg: "ffmpeg" }),
      getVideoDownloadPrefs: async () => DEFAULT_VIDEO_DOWNLOAD,
      partitionForIngest: async () => "test",
      writeNetscapeCookies: async () => ({
        path: "cookies.txt",
        count: cookies,
        cleanup: async () => {},
      }),
      runYtDlp,
    },
  );
  if (result.ok) cleanups.push(result.cleanup);
  return { ok: result.ok, ranFor };
}

function progressFor(minutes: number): Array<Printed> {
  return Array.from({ length: minutes }, () => [PROGRESS, MINUTE]);
}

describe("downloadVideo time limit", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("finishes a download that keeps making progress past ten minutes", async () => {
    expect(await downloadFor(progressFor(45))).toEqual({
      ok: true,
      ranFor: [45 * MINUTE],
    });
  });

  it("stops a download that goes silent", async () => {
    const printed: Array<Printed> = [
      ...progressFor(2),
      [PROGRESS, 5 * MINUTE],
      [PROGRESS, 0],
    ];
    expect(await downloadFor(printed)).toEqual({
      ok: false,
      ranFor: [2 * MINUTE + 90 * SECOND],
    });
  });

  it("waits for a long merge, then goes back to the usual silence limit", async () => {
    const merge: Array<Printed> = [
      ...progressFor(2),
      ["POND_STEP:started", 0],
      ["[Merger] Merging formats", 8 * MINUTE],
      ["POND_STEP:finished", 0],
    ];
    expect(await downloadFor(merge)).toEqual({
      ok: true,
      ranFor: [10 * MINUTE],
    });
    expect(
      await downloadFor([...merge, [PROGRESS, 5 * MINUTE], [PROGRESS, 0]]),
    ).toEqual({ ok: false, ranFor: [10 * MINUTE + 90 * SECOND] });
  });

  it("stops a merge that hangs", async () => {
    const printed: Array<Printed> = [
      ["POND_STEP:started", 30 * MINUTE],
      ["POND_STEP:finished", 0],
    ];
    expect(await downloadFor(printed)).toEqual({
      ok: false,
      ranFor: [10 * MINUTE],
    });
  });

  it("stops an endless download before the task's own limit, without starting over", async () => {
    const { ok, ranFor } = await downloadFor(progressFor(120), { cookies: 1 });
    expect(ok).toBe(false);
    expect(ranFor).toEqual([55 * MINUTE]);
    expect(TASK_WATCHDOG_MS.fetch_video_ytdlp).toBeGreaterThan(55 * MINUTE);
  });

  it("shares the limit between the attempts with and without cookies", async () => {
    const printed: Array<Printed> = [
      ...progressFor(30),
      [PROGRESS, 5 * MINUTE],
      ...progressFor(60),
    ];
    const { ok, ranFor } = await downloadFor(printed, { cookies: 1 });
    expect(ok).toBe(false);
    expect(ranFor).toEqual([31.5 * MINUTE, 55 * MINUTE]);
  });

  it("cancels a long download at once", async () => {
    expect(
      await downloadFor(progressFor(45), {
        cancelAt: 20 * MINUTE,
        cookies: 1,
      }),
    ).toEqual({ ok: false, ranFor: [20 * MINUTE] });
  });
});
