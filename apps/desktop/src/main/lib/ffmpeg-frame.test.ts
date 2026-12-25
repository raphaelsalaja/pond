import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { binariesAvailable } from "../core/refresh/binaries";
import {
  embeddingFrameTimestamps,
  extractFrameAt,
  extractSampledFrames,
  frameInputs,
  sampleFrameTimestamps,
} from "./ffmpeg-frame";
import { createFrameFailureMemo } from "./frame-failure-memo";

/** Resolves with what ffmpeg printed, since it can exit cleanly without a picture. */
function run(bin: string, args: Array<string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code, signal) =>
      code === 0
        ? resolve(stderr)
        : reject(new Error(`ffmpeg exited ${code ?? signal}: ${stderr}`)),
    );
  });
}

/** Keeps why ffmpeg gave no picture, so a failed assertion prints it. */
const reasons = (pictures: Array<Buffer | string>) =>
  pictures.filter((picture) => !Buffer.isBuffer(picture));

async function grab(path: string, timeSec: number): Promise<Buffer | null> {
  const frame = await extractFrameAt(path, timeSec);
  const bytes = frame ? await readFile(frame.path) : null;
  await frame?.cleanup();
  return bytes;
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

    describe("one frame at a time", () => {
      const TIMES = [0, 1, 2.517, 3.95];
      const seeked: Array<Buffer | string> = [];
      const decoded: Array<Buffer | string> = [];
      const overshot: Array<Buffer | string> = [];
      const grabbed: Array<Buffer | null> = [];
      const expected: Array<Buffer | string> = [];
      const missing: Array<Buffer | null> = [];

      beforeAll(async () => {
        const ffmpeg = binariesAvailable().ffmpeg ?? "";
        const clip = async (name: string, flags: Array<string> = []) => {
          const path = join(root, name);
          const source =
            "-loglevel error -f lavfi -i testsrc2=s=320x240:r=30:d=4 -f lavfi -i sine=d=4 -c:v libx264 -pix_fmt yuv420p -bf 3 -g 30";
          await run(ffmpeg, [...source.split(" "), ...flags, path]);
          return path;
        };
        const picture = async (input: Array<string> | undefined) => {
          const out = join(root, "picture.jpg");
          const output = "-frames:v 1 -q:v 3 -f image2".split(" ");
          const args = ["-loglevel", "error", ...(input ?? []), ...output, out];
          let printed = "";
          try {
            printed = await run(ffmpeg, args);
            return await readFile(out);
          } catch (error) {
            return `${args.join(" ")}\n${printed}${String(error)}`;
          } finally {
            await rm(out, { force: true });
          }
        };

        const mp4 = await clip("seek.mp4");
        for (const time of TIMES) {
          const [seek, decode] = frameInputs(mp4, time);
          seeked.push(await picture(seek));
          decoded.push(await picture(decode));
        }
        for (const path of [
          await clip("fragmented.mp4", [
            "-movflags",
            "+frag_keyframe+empty_moov+default_base_moof",
          ]),
          await clip("transport.ts"),
        ]) {
          const [seek, decode] = frameInputs(path, 2);
          overshot.push(await picture(seek));
          expected.push(await picture(decode));
          grabbed.push(await grab(path, 2));
        }
        missing.push(await grab(mp4, 60), await grab(audio, 1));
      }, 60_000);

      it("seeks to the frame instead of decoding up to it", () => {
        const [first] = frameInputs("clip.mp4", 90);
        expect(first?.indexOf("-ss")).toBeLessThan(first?.indexOf("-i") ?? -1);
        expect(reasons(seeked)).toEqual([]);
        expect(seeked).toEqual(decoded);
      });

      it("decodes from the start when the seek overshoots", () => {
        expect(reasons(overshot)).toHaveLength(2);
        expect(reasons(expected)).toEqual([]);
        expect(grabbed).toEqual(expected);
      });

      it("returns nothing past the end or without a picture", () => {
        expect(missing).toEqual([null, null]);
      });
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
