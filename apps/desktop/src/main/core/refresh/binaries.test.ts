import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractFrameAt } from "../../lib/ffmpeg-frame";
import { binariesAvailable } from "./binaries";

const execFileAsync = promisify(execFile);

/** The byte that opens each label picks its charset, and Linux loaded a different system module for each one. */
const LABELS = [
  ["no charset", "Pond"],
  ["Cyrillic", "\u0001Pond"],
  ["Western European", "\u000bPond"],
  ["Unicode", "Pönd"],
] as const;

describe("the ffmpeg Pond runs", () => {
  let root = "";
  const opened: Array<string> = [];

  beforeAll(async () => {
    const { ffmpeg } = binariesAvailable();
    if (!ffmpeg) throw new Error("Expected the bundled ffmpeg");
    root = await mkdtemp(join(tmpdir(), "pond-binaries-"));
    const source = "-f lavfi -i testsrc2=s=64x64:r=10:d=1 -pix_fmt yuv420p";
    for (const [name, label] of LABELS) {
      const clip = join(root, "clip.ts");
      await execFileAsync(ffmpeg, [
        ...`-y -loglevel error ${source} -metadata`.split(" "),
        `service_name=${label}`,
        clip,
      ]);
      const frame = await extractFrameAt(clip, 0);
      if (frame) opened.push(name);
      await frame?.cleanup();
    }
  });

  afterAll(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it("opens an MPEG-TS video whatever charset its label uses", () => {
    expect(opened).toEqual(LABELS.map(([name]) => name));
  });
});
