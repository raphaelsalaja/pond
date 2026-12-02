import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFrameFailureMemo } from "./frame-failure-memo";

describe("frame failure memo", () => {
  let root = "";
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "pond-frame-memo-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("remembers a failed file across instances", async () => {
    const video = join(root, "broken.mp4");
    await writeFile(video, "not a video");
    const store = join(root, "cache", "failures.json");
    const first = createFrameFailureMemo(store);
    expect(await first.isKnownFailure(video)).toBe(false);
    await first.recordFailure(video);
    expect(await first.isKnownFailure(video)).toBe(true);
    expect(await createFrameFailureMemo(store).isKnownFailure(video)).toBe(
      true,
    );
  });

  it("forgets a file once it changes", async () => {
    const video = join(root, "broken.mp4");
    await writeFile(video, "not a video");
    const memo = createFrameFailureMemo(join(root, "failures.json"));
    await memo.recordFailure(video);
    await writeFile(video, "a repaired video");
    await utimes(video, new Date(), new Date(Date.now() + 5000));
    expect(await memo.isKnownFailure(video)).toBe(false);
  });

  it("keeps only the newest failures", async () => {
    const memo = createFrameFailureMemo(join(root, "failures.json"), 2);
    const files = ["a.mp4", "b.mp4", "c.mp4"].map((name) => join(root, name));
    for (const file of files) {
      await writeFile(file, file);
      await memo.recordFailure(file);
    }
    expect(await memo.isKnownFailure(files[0] ?? "")).toBe(false);
    expect(await memo.isKnownFailure(files[2] ?? "")).toBe(true);
  });

  it("ignores missing files and an unreadable store", async () => {
    const store = join(root, "failures.json");
    await writeFile(store, "{");
    const memo = createFrameFailureMemo(store);
    await memo.recordFailure(join(root, "missing.mp4"));
    expect(await memo.isKnownFailure(join(root, "missing.mp4"))).toBe(false);
  });
});
