import assert from "node:assert/strict";
import test from "node:test";
import { macAvFetchTargets } from "./fetch-mac-ffmpeg.mjs";

void test("packaging fetches ffmpeg and ffprobe for both Mac architectures", () => {
  assert.deepEqual(macAvFetchTargets({ platform: "darwin", arch: "arm64" }), [
    { arch: "arm64", slice: "arm64", tool: "ffmpeg" },
    { arch: "arm64", slice: "arm64", tool: "ffprobe" },
    { arch: "x64", slice: "x86_64", tool: "ffmpeg" },
    { arch: "x64", slice: "x86_64", tool: "ffprobe" },
  ]);
});

void test("arm64 development fetches only the true-arm ffprobe fallback", () => {
  assert.deepEqual(
    macAvFetchTargets({ dev: true, platform: "darwin", arch: "arm64" }),
    [{ arch: "arm64", slice: "arm64", tool: "ffprobe" }],
  );
});

void test("x64 development uses the existing static package binaries", () => {
  assert.deepEqual(
    macAvFetchTargets({ dev: true, platform: "darwin", arch: "x64" }),
    [],
  );
});

void test("non-Mac platforms do not fetch Mac binaries", () => {
  assert.deepEqual(macAvFetchTargets({ platform: "linux", arch: "x64" }), []);
});
