import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { binariesAvailable } from "../core/refresh/binaries";
import {
  embeddingFrameTimestamps,
  extractSampledFrames,
  sampleFrameTimestamps,
} from "./ffmpeg-frame";
import { createFrameFailureMemo } from "./frame-failure-memo";

function run(bin: string, args: Array<string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)),
    );
  });
}

describe("video frame sampling", () => {
  it("samples the first thirty-two seconds at one frame per second", () => {
    expect(embeddingFrameTimestamps(3.2, 32)).toEqual([0, 1, 2, 3]);
    const samples = embeddingFrameTimestamps(120, 32);
    expect(samples).toHaveLength(32);
    expect(samples[0]).toBe(0);
    expect(samples[31]).toBe(31);
  });

  it("samples short videos away from duplicate endpoints", () => {
    expect(sampleFrameTimestamps(8, 12)).toEqual([2, 4, 6]);
  });

  it("adds bounded samples as duration grows", () => {
    const samples = sampleFrameTimestamps(300, 12);
    expect(samples).toHaveLength(12);
    expect(samples[0]).toBeCloseTo(300 / 13);
    expect(samples[11]).toBeCloseTo((300 * 12) / 13);
  });

  it("honors the caller cap", () => {
    expect(sampleFrameTimestamps(300, 5)).toHaveLength(5);
    expect(sampleFrameTimestamps(Number.NaN, 12)).toEqual([]);
  });

  describe("with ffmpeg fixtures", () => {
    let root = "";
    let video = "";
    let audio = "";
    let shortVideo = "";

    beforeAll(async () => {
      const ffmpeg = binariesAvailable().ffmpeg;
      if (!ffmpeg) {
        throw new Error("Expected the bundled ffmpeg");
      }
      root = await mkdtemp(join(tmpdir(), "pond-frame-fixture-"));
      video = join(root, "neutral.mp4");
      audio = join(root, "audio-only.m4a");
      shortVideo = join(root, "short-video-long-audio.mp4");
      await run(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=640x480:d=2",
        "-pix_fmt",
        "yuv420p",
        video,
      ]);
      await run(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=2",
        audio,
      ]);
      /** The container reports the audio's six seconds; the video track ends after one. */
      await run(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=320x240:d=1",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=6",
        "-pix_fmt",
        "yuv420p",
        shortVideo,
      ]);
    });

    afterAll(async () => {
      if (root) {
        await rm(root, { recursive: true, force: true });
      }
    });

    it("cleans every extracted frame and fails closed", async () => {
      const extracted = await extractSampledFrames(video, 3);
      expect(extracted?.frames).toHaveLength(3);
      const firstPath = extracted?.frames[0]?.path;
      expect(firstPath).toBeDefined();
      await extracted?.cleanup();
      await extracted?.cleanup();
      await expect(stat(firstPath ?? "")).rejects.toThrow();

      const beforeFailure = new Set(
        (await readdir(tmpdir())).filter((name) =>
          name.startsWith("pond-frames-"),
        ),
      );
      await expect(extractSampledFrames(audio, 3)).resolves.toBe(null);
      const afterFailure = new Set(
        (await readdir(tmpdir())).filter((name) =>
          name.startsWith("pond-frames-"),
        ),
      );
      expect(afterFailure).toEqual(beforeFailure);
      await expect(
        extractSampledFrames(join(root, "missing.mp4"), 3),
      ).resolves.toBe(null);
    });

    it("returns the frames ffmpeg emitted when it emits fewer than asked", async () => {
      const extracted = await extractSampledFrames(shortVideo, 32, "embedding");
      expect(extracted).not.toBe(null);
      const count = extracted?.frames.length ?? 0;
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThan(6);
      expect(extracted?.timestamps).toHaveLength(count);
      await extracted?.cleanup();
    });

    it("stops sampling a file ffmpeg rejected", async () => {
      const failures = createFrameFailureMemo(join(root, "failures.json"));
      await expect(
        extractSampledFrames(audio, 3, "spread", failures),
      ).resolves.toBe(null);
      expect(await failures.isKnownFailure(audio)).toBe(true);
      expect(await failures.isKnownFailure(video)).toBe(false);
      await extractSampledFrames(video, 3, "spread", failures).then((frames) =>
        frames?.cleanup(),
      );
      expect(await failures.isKnownFailure(video)).toBe(false);
    });
  });
});
