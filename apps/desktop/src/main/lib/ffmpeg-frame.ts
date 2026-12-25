import { spawn } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import log from "electron-log/main.js";
import { binariesAvailable } from "../core/refresh/binaries";
import type { FrameFailureMemo } from "./frame-failure-memo";
import { killProcessTree } from "./process-tree";

const HARD_TIMEOUT_MS = 10_000;
const SAMPLE_TIMEOUT_MS = 30_000;
const TIMEOUT_CODE = 124;

/** ffmpeg rejected the file itself, as opposed to timing out or failing to start. */
function isTerminalExit(code: number) {
  return code > 0 && code !== TIMEOUT_CODE;
}

export interface ExtractedFrame {
  path: string;
  mimeType: string;
  size: number;
  cleanup: () => Promise<void>;
}

export interface ExtractedFrames {
  frames: Array<Omit<ExtractedFrame, "cleanup">>;
  timestamps: Array<number>;
  durationSec: number;
  cleanup: () => Promise<void>;
}

export function sampleFrameTimestamps(
  durationSec: number,
  maxFrames: number,
): Array<number> {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }
  const cap = Math.min(12, Math.max(3, Math.floor(maxFrames)));
  const count = Math.min(cap, Math.max(3, Math.ceil(durationSec / 30) + 2));
  return Array.from({ length: count }, (_, index) =>
    Number((((index + 1) * durationSec) / (count + 1)).toFixed(3)),
  );
}

export function embeddingFrameTimestamps(
  durationSec: number,
  maxFrames = 32,
): Array<number> {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }
  const cappedDuration = Math.min(durationSec, 32);
  const count = Math.min(
    Math.max(1, Math.floor(maxFrames)),
    Math.max(1, Math.ceil(cappedDuration)),
  );
  return Array.from({ length: count }, (_, index) => index);
}

export async function extractFirstFrame(
  videoPath: string,
): Promise<ExtractedFrame | null> {
  return extractJpeg(videoPath, [["-ss", "0", "-i", videoPath]]);
}

/**
 * The ffmpeg inputs to try, in order, for the picture at `timeSec`.
 *
 * The first seeks before `-i`, so ffmpeg decodes from the nearest keyframe
 * rather than from the start of the file. A seek can also land on a keyframe
 * after the requested time. `setpts` then pushes every frame past the end of
 * `trim`, so ffmpeg stops without a picture instead of returning a later frame.
 * Other containers seek to the wrong time, so it opens only MP4, MOV, Matroska,
 * and WebM. The second decodes from the start, which is slow but always right.
 */
export function frameInputs(
  videoPath: string,
  timeSec: number,
): Array<Array<string>> {
  const seek = String(Math.max(0, Number.isFinite(timeSec) ? timeSec : 0));
  return [
    [
      "-noaccurate_seek",
      "-format_whitelist",
      "mov,matroska",
      "-ss",
      seek,
      "-i",
      videoPath,
      "-vf",
      String.raw`setpts=PTS+gt(STARTPTS\,0)*1000000/TB,trim=start=0:end=1000000`,
    ],
    ["-i", videoPath, "-ss", seek],
  ];
}

export async function extractFrameAt(
  videoPath: string,
  timeSec: number,
): Promise<ExtractedFrame | null> {
  return extractJpeg(videoPath, frameInputs(videoPath, timeSec));
}

/**
 * Samples frames from a video. Returns only the frames ffmpeg emitted, with
 * their timestamps; a short or damaged video yields fewer than requested.
 * A file that yields no frames for a reason other than a timeout is recorded
 * in `failures` and skipped on later calls.
 */
export async function extractSampledFrames(
  videoPath: string,
  maxFrames = 12,
  strategy: "spread" | "embedding" = "spread",
  failures?: FrameFailureMemo,
): Promise<ExtractedFrames | null> {
  const { ffmpeg } = binariesAvailable();
  if (!ffmpeg) {
    log.debug("[pond ffmpeg-frame] binary unavailable, skipping", videoPath);
    return null;
  }
  if (await failures?.isKnownFailure(videoPath)) return null;
  const probe = await probeDuration(ffmpeg, videoPath);
  if (probe.durationSec === null) {
    if (probe.terminal) await failures?.recordFailure(videoPath);
    return null;
  }
  const durationSec = probe.durationSec;
  const timestamps =
    strategy === "embedding"
      ? embeddingFrameTimestamps(durationSec, maxFrames)
      : sampleFrameTimestamps(durationSec, maxFrames);
  if (timestamps.length === 0) return null;
  const sampledDurationSec =
    strategy === "embedding" ? Math.min(durationSec, 32) : durationSec;

  let outputDir: string | null = null;
  let cleanupCalled = false;
  const cleanup = async () => {
    if (cleanupCalled) return;
    cleanupCalled = true;
    if (outputDir) {
      try {
        await rm(outputDir, { recursive: true, force: true });
      } catch (error) {
        log.warn("[pond ffmpeg-frame] tmpdir cleanup failed", outputDir, error);
      }
    }
  };

  try {
    outputDir = await mkdtemp(join(tmpdir(), "pond-frames-"));
    const paths = timestamps.map((_, index) =>
      join(outputDir ?? "", `frame-${index}.jpg`),
    );
    const inputArgs = timestamps.flatMap((timestamp) => [
      "-ss",
      String(timestamp),
      "-i",
      videoPath,
    ]);
    const outputArgs = paths.flatMap((path, index) => [
      "-map",
      `${index}:v:0`,
      "-frames:v",
      "1",
      "-vf",
      "scale=384:384:force_original_aspect_ratio=increase,crop=384:384",
      "-q:v",
      "4",
      "-f",
      "image2",
      "-update",
      "1",
      path,
    ]);
    const samplingArgs =
      strategy === "embedding"
        ? [
            "-threads",
            "2",
            "-i",
            videoPath,
            "-vf",
            "fps=1:start_time=0:round=up:eof_action=pass,scale=384:384:force_original_aspect_ratio=increase,crop=384:384",
            "-vsync",
            "vfr",
            "-frames:v",
            String(timestamps.length),
            "-q:v",
            "4",
            "-start_number",
            "0",
            join(outputDir, "frame-%d.jpg"),
          ]
        : [...inputArgs, ...outputArgs];
    const { code, stderr } = await runWithTimeout(
      ffmpeg,
      ["-hide_banner", "-loglevel", "error", "-y", ...samplingArgs],
      SAMPLE_TIMEOUT_MS,
    );
    if (code !== 0) {
      log.warn(
        "[pond ffmpeg-frame] sample extraction failed",
        code,
        videoPath,
        stderr.slice(-400),
      );
      if (isTerminalExit(code)) await failures?.recordFailure(videoPath);
      await cleanup();
      return null;
    }
    const emitted = await Promise.all(
      paths.map(async (path, index) => {
        const size = await stat(path).then(
          (info) => info.size,
          () => 0,
        );
        return { path, size, timestamp: timestamps[index] ?? 0 };
      }),
    );
    const kept = emitted.filter((frame) => frame.size > 0);
    if (kept.length === 0) {
      log.warn("[pond ffmpeg-frame] sampling emitted no frames", videoPath);
      await failures?.recordFailure(videoPath);
      await cleanup();
      return null;
    }
    return {
      frames: kept.map(({ path, size }) => ({
        path,
        mimeType: "image/jpeg",
        size,
      })),
      timestamps: kept.map((frame) => frame.timestamp),
      durationSec: sampledDurationSec,
      cleanup,
    };
  } catch (error) {
    log.warn("[pond ffmpeg-frame] sample extraction error", videoPath, error);
    await cleanup();
    return null;
  }
}

function jpegArgv(input: Array<string>, outPath: string): Array<string> {
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    ...input,
    "-frames:v",
    "1",
    "-q:v",
    "3",
    "-f",
    "image2",
    outPath,
  ];
}

/** Tries each input in turn until one yields a picture. A timeout ends the search. */
async function extractJpeg(
  videoPath: string,
  inputs: Array<Array<string>>,
): Promise<ExtractedFrame | null> {
  const { ffmpeg } = binariesAvailable();
  if (!ffmpeg) {
    log.debug("[pond ffmpeg-frame] binary unavailable, skipping", videoPath);
    return null;
  }

  let outputDir: string | null = null;
  let cleanupCalled = false;
  const cleanup = async () => {
    if (cleanupCalled) return;
    cleanupCalled = true;
    if (outputDir) {
      try {
        await rm(outputDir, { recursive: true, force: true });
      } catch (error) {
        log.warn("[pond ffmpeg-frame] tmpdir cleanup failed", outputDir, error);
      }
    }
  };

  try {
    outputDir = await mkdtemp(join(tmpdir(), "pond-frame-"));
    const outPath = join(outputDir, "frame.jpg");
    let failure = "";
    for (const input of inputs) {
      const { code, stderr } = await runWithTimeout(
        ffmpeg,
        jpegArgv(input, outPath),
        HARD_TIMEOUT_MS,
      );
      const size =
        code === 0
          ? await stat(outPath).then(
              (info) => info.size,
              () => 0,
            )
          : 0;
      if (size > 0) {
        return { path: outPath, mimeType: "image/jpeg", size, cleanup };
      }
      failure = `exit ${code} ${stderr.slice(-400)}`;
      if (code === TIMEOUT_CODE) break;
    }
    log.warn("[pond ffmpeg-frame] no picture", videoPath, failure);
    await cleanup();
    return null;
  } catch (error) {
    log.warn("[pond ffmpeg-frame] unexpected error", videoPath, error);
    await cleanup();
    return null;
  }
}

export async function probeMediaDuration(path: string): Promise<number | null> {
  const { ffmpeg } = binariesAvailable();
  return ffmpeg ? (await probeDuration(ffmpeg, path)).durationSec : null;
}

const GRAY_TIMEOUT_MS = 120_000;

/** Decodes evenly spaced frames straight to tiny greyscale buffers over a pipe, so nothing touches disk. */
export async function sampleGrayFrames(
  videoPath: string,
  options: {
    windowSeconds: number;
    count: number;
    width: number;
    height: number;
  },
): Promise<Array<Uint8Array> | null> {
  const { ffmpeg } = binariesAvailable();
  if (!ffmpeg) return null;
  const { windowSeconds, count, width, height } = options;
  if (!(windowSeconds > 0) || count < 1) return null;
  const frameBytes = width * height;
  const outcome = await runCapturingStdout(
    ffmpeg,
    [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-threads",
      "1",
      "-i",
      videoPath,
      "-t",
      String(windowSeconds),
      "-an",
      "-sn",
      "-dn",
      "-vf",
      `fps=${(count / windowSeconds).toFixed(6)},scale=${width}:${height}:flags=area,format=gray`,
      "-frames:v",
      String(count),
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "pipe:1",
    ],
    GRAY_TIMEOUT_MS,
    (count + 1) * frameBytes,
  );
  if (outcome.code !== 0) {
    log.warn(
      "[pond ffmpeg-frame] gray sampling failed",
      outcome.code,
      videoPath,
      outcome.stderr.slice(-400),
    );
    return null;
  }
  const frames: Array<Uint8Array> = [];
  for (
    let offset = 0;
    offset + frameBytes <= outcome.stdout.length && frames.length < count;
    offset += frameBytes
  ) {
    frames.push(
      Uint8Array.from(outcome.stdout.subarray(offset, offset + frameBytes)),
    );
  }
  return frames;
}

function runCapturingStdout(
  bin: string,
  argv: Array<string>,
  timeoutMs: number,
  byteLimit: number,
): Promise<ProcOutcome & { stdout: Buffer }> {
  return new Promise((resolve) => {
    const child = spawn(bin, argv, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const chunks: Array<Buffer> = [];
    let bytes = 0;
    let stderr = "";
    let settled = false;
    const finish = (code: number, note = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        stderr: note ? `${stderr}\n${note}` : stderr,
        stdout: Buffer.concat(chunks, Math.min(bytes, byteLimit)),
      });
    };
    const kill = (code: number, note: string) => {
      try {
        killProcessTree(child, "SIGKILL");
      } catch {
        /** The process may already have exited. */
      }
      finish(code, note);
    };
    const timer = setTimeout(
      () => kill(124, "[pond ffmpeg-frame] timeout"),
      timeoutMs,
    );
    child.stdout?.on("data", (chunk: Buffer) => {
      if (bytes + chunk.length > byteLimit) {
        kill(125, "[pond ffmpeg-frame] output budget exceeded");
        return;
      }
      bytes += chunk.length;
      chunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-8000);
    });
    child.on("error", (err) => finish(-1, String(err)));
    child.on("close", (code) => finish(code ?? -1));
  });
}

async function probeDuration(
  ffmpeg: string,
  videoPath: string,
): Promise<{ durationSec: number | null; terminal: boolean }> {
  const { code, stderr } = await runWithTimeout(
    ffmpeg,
    ["-hide_banner", "-i", videoPath, "-t", "0", "-f", "null", "-"],
    HARD_TIMEOUT_MS,
  );
  /** A file ffmpeg reads to the end or rejects, yet reports no duration for, never will. */
  const terminal = code === 0 || isTerminalExit(code);
  const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (!match) return { durationSec: null, terminal };
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const durationSec = hours * 3600 + minutes * 60 + seconds;
  return {
    durationSec:
      Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null,
    terminal,
  };
}

interface ProcOutcome {
  code: number;
  stderr: string;
}

function runWithTimeout(
  bin: string,
  argv: Array<string>,
  timeoutMs: number,
): Promise<ProcOutcome> {
  return new Promise((resolve) => {
    const child = spawn(bin, argv, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        killProcessTree(child, "SIGKILL");
      } catch {
        /** The process may already have exited. */
      }
      resolve({
        code: TIMEOUT_CODE,
        stderr: `${stderr}\n[pond ffmpeg-frame] timeout`,
      });
    }, timeoutMs);

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 32_000) stderr = stderr.slice(-32_000);
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: -1, stderr: String(err) });
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code ?? -1, stderr });
    });
  });
}
