import { existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  hasCachedThumbnail,
  sweepThumbnailCache,
  THUMBNAIL_MAX_IDLE_MS,
} from "./thumbnail-cache";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 30);

let root: string;

async function put(path: string, ageMs: number): Promise<void> {
  const abs = join(root, path);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, Buffer.alloc(10));
  const time = new Date(NOW - ageMs);
  await utimes(abs, time, time);
}

async function age(path: string, ageMs: number): Promise<void> {
  const time = new Date(NOW - ageMs);
  await utimes(join(root, path), time, time);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pond-thumbs-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("sweepThumbnailCache", () => {
  it("removes idle thumbnails and Saves that are gone, and keeps the rest", async () => {
    await put("open/live/fresh.webp", DAY_MS);
    await put("open/live/superseded.webp", THUMBNAIL_MAX_IDLE_MS + DAY_MS);
    await put("open/deleted/recent.webp", DAY_MS);
    await age("open/deleted", 2 * DAY_MS);
    await put("open/just-created/new.webp", 0);
    await age("open/just-created", 0);
    await put("open/save_01/fresh.webp", DAY_MS);
    await age("open/save_01", 2 * DAY_MS);
    await put("other/kept/recent.webp", DAY_MS);
    await put("other/idle/old.webp", THUMBNAIL_MAX_IDLE_MS + DAY_MS);

    const result = await sweepThumbnailCache({
      root,
      libraryId: "open",
      liveSaveIds: new Set(["live", "save:01"]),
      now: NOW,
    });

    expect(result).toEqual({ removed: 3, freedBytes: 30 });
    expect(existsSync(join(root, "open/live/fresh.webp"))).toBe(true);
    expect(existsSync(join(root, "open/live/superseded.webp"))).toBe(false);
    expect(existsSync(join(root, "open/deleted"))).toBe(false);
    expect(existsSync(join(root, "open/just-created/new.webp"))).toBe(true);
    expect(existsSync(join(root, "open/save_01/fresh.webp"))).toBe(true);
    expect(existsSync(join(root, "other/kept/recent.webp"))).toBe(true);
    expect(existsSync(join(root, "other/idle"))).toBe(false);
  });

  it("removes a closed Library's folder once nothing in it is left", async () => {
    await put("other/idle/old.webp", THUMBNAIL_MAX_IDLE_MS + DAY_MS);

    await sweepThumbnailCache({
      root,
      libraryId: "open",
      liveSaveIds: new Set(),
      now: NOW,
    });

    expect(existsSync(join(root, "other"))).toBe(false);
  });

  it("does nothing when the cache folder does not exist", async () => {
    expect(
      await sweepThumbnailCache({
        root: join(root, "missing"),
        libraryId: "open",
        liveSaveIds: new Set(),
        now: NOW,
      }),
    ).toEqual({ removed: 0, freedBytes: 0 });
  });
});

describe("hasCachedThumbnail", () => {
  it("marks a thumbnail that has not been used for a while as used now", async () => {
    await put("open/live/stale.webp", 30 * DAY_MS);
    const path = join(root, "open/live/stale.webp");

    expect(hasCachedThumbnail(path, NOW)).toBe(true);

    await expect
      .poll(() => statSync(path).mtimeMs)
      .toBe(new Date(NOW).getTime());
  });

  it("leaves a recently used thumbnail untouched", async () => {
    await put("open/live/recent.webp", DAY_MS);
    const path = join(root, "open/live/recent.webp");

    expect(hasCachedThumbnail(path, NOW)).toBe(true);

    expect(statSync(path).mtimeMs).toBe(NOW - DAY_MS);
  });

  it("reports a missing thumbnail", () => {
    expect(hasCachedThumbnail(join(root, "missing.webp"), NOW)).toBe(false);
  });
});
