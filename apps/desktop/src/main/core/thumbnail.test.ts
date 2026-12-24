import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { THUMBNAIL_CACHE_VERSION } from "../../shared/media-index";
import { invalidatePaths, resolvePaths, thumbnailCacheRoot } from "../paths";
import { resolveCardThumbnail } from "./thumbnail";

/** Sharp's cache holds input files open, which blocks temp cleanup on Windows. */
sharp.cache(false);

const rotatedHeicFixture = fileURLToPath(
  new URL("../../../test/fixtures/quadrant.heic", import.meta.url),
);

function nearChannel(
  actual: Array<number | undefined>,
  expected: Array<number>,
): boolean {
  return actual.every(
    (channel, index) => Math.abs((channel ?? 0) - (expected[index] ?? 0)) < 50,
  );
}

const paths = { root: "" };

beforeEach(async () => {
  paths.root = await mkdtemp(join(tmpdir(), "pond-card-thumbnail-"));
  resolvePaths(paths.root);
});

afterEach(async () => {
  await rm(thumbnailCacheRoot(), {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 50,
  });
  invalidatePaths();
  await rm(paths.root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 50,
  });
});

async function writePhotoAt(
  path: string,
  background = "#e17055",
): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    await sharp({
      create: { width: 1200, height: 900, channels: 3, background },
    })
      .png()
      .toBuffer(),
  );
  return path;
}

async function writePhoto(name: string): Promise<string> {
  return writePhotoAt(join(paths.root, name));
}

describe("resolveCardThumbnail", () => {
  it("generates a thumbnail for an uncached card instead of serving the original", async () => {
    const source = await writePhoto("photo.png");

    const target = await resolveCardThumbnail({
      saveId: "card-save",
      sourcePath: source,
      width: 256,
      version: "fixture-v1",
    });

    expect(target.path).not.toBe(source);
    expect(target.immutable).toBe(true);
    const metadata = await sharp(await readFile(target.path)).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 256, height: 192 });
  });

  it("serves the same cached thumbnail on the next request", async () => {
    const source = await writePhoto("photo.png");
    const request = {
      saveId: "card-save",
      sourcePath: source,
      width: 384,
      version: "fixture-v1",
    };

    const first = await resolveCardThumbnail(request);
    const second = await resolveCardThumbnail(request);

    expect(second).toEqual(first);
  });

  it("serves the same cached thumbnail after the source file moves with its Library", async () => {
    const originalRoot = join(paths.root, "original.pond");
    invalidatePaths();
    resolvePaths(originalRoot);
    const source = await writePhotoAt(
      join(originalRoot, "items", "card-save.info", "photo.png"),
    );
    const request = {
      saveId: "card-save",
      sourcePath: source,
      width: 384,
      version: "fixture-v1",
    };
    const first = await resolveCardThumbnail(request);

    const movedRoot = join(paths.root, "moved.pond");
    await rename(originalRoot, movedRoot);
    invalidatePaths();
    resolvePaths(movedRoot);
    const moved = join(movedRoot, "items", "card-save.info", "photo.png");
    const second = await resolveCardThumbnail({
      ...request,
      sourcePath: moved,
    });

    expect(second.path).toBe(first.path);
  });

  it("keeps nested Save files with the same basename in distinct cache entries", async () => {
    const savePackage = join(paths.root, "items", "card-save.info");
    const firstSource = await writePhotoAt(
      join(savePackage, "assets-one", "photo.png"),
      "#e17055",
    );
    const secondSource = await writePhotoAt(
      join(savePackage, "assets-two", "photo.png"),
      "#0984e3",
    );
    const request = {
      saveId: "card-save",
      width: 384,
      version: "fixture-v1",
    };

    const first = await resolveCardThumbnail({
      ...request,
      sourcePath: firstSource,
    });
    const second = await resolveCardThumbnail({
      ...request,
      sourcePath: secondSource,
    });

    expect(second.path).not.toBe(first.path);
  });

  it("migrates thumbnails written with legacy absolute-path cache keys", async () => {
    const source = await writePhoto("photo.png");
    const request = {
      saveId: "card-save",
      sourcePath: source,
      width: 384,
      version: "fixture-v1",
    };
    const first = await resolveCardThumbnail(request);
    const legacyKey = createHash("sha1")
      .update(
        `${source}|${request.version}|${request.width}|webp|${THUMBNAIL_CACHE_VERSION}`,
      )
      .digest("hex")
      .slice(0, 20);
    const legacy = join(dirname(first.path), `${legacyKey}.webp`);
    await rename(first.path, legacy);

    const second = await resolveCardThumbnail(request);

    expect(second.path).toBe(first.path);
  });

  it("migrates a legacy thumbnail after deriving the source version", async () => {
    const source = await writePhotoAt(
      join(paths.root, "items", "card-save.info", "photo.png"),
    );
    const request = {
      saveId: "card-save",
      sourcePath: source,
      width: 384,
      version: null,
    };
    const first = await resolveCardThumbnail(request);
    const info = await stat(source);
    const version = `${Math.round(info.mtimeMs)}-${info.size}`;
    const legacyKey = createHash("sha1")
      .update(
        `${source}|${version}|${request.width}|webp|${THUMBNAIL_CACHE_VERSION}`,
      )
      .digest("hex")
      .slice(0, 20);
    const legacy = join(dirname(first.path), `${legacyKey}.webp`);
    await rename(first.path, legacy);

    const second = await resolveCardThumbnail(request);

    expect(second.path).toBe(first.path);
  });

  it("keeps a thumbnail for a versionless URL out of the immutable cache", async () => {
    const source = await writePhoto("photo.png");

    const target = await resolveCardThumbnail({
      saveId: "card-save",
      sourcePath: source,
      width: 256,
      version: null,
    });

    expect(target.path).not.toBe(source);
    expect(target.immutable).toBe(false);
  });

  it("falls back to the original when no thumbnail can be made", async () => {
    const source = join(paths.root, "broken.png");
    await writeFile(source, Buffer.from("not an image"));

    const target = await resolveCardThumbnail({
      saveId: "card-save",
      sourcePath: source,
      width: 256,
      version: "fixture-v1",
    });

    expect(target).toEqual({ path: source, immutable: false });
  });

  it("falls through to Office previews when Electron nativeImage is unavailable", async () => {
    const zip = new JSZip();
    const preview = await sharp({
      create: { width: 400, height: 300, channels: 3, background: "#0984e3" },
    })
      .png()
      .toBuffer();
    zip.file("docProps/thumbnail.png", preview);
    const source = join(paths.root, "deck.docx");
    await writeFile(source, await zip.generateAsync({ type: "nodebuffer" }));

    const target = await resolveCardThumbnail({
      saveId: "card-save",
      sourcePath: source,
      width: 160,
      version: "fixture-v1",
    });

    expect(target.path).not.toBe(source);
    const metadata = await sharp(await readFile(target.path)).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 160, height: 120 });
  });

  it.skipIf(process.platform !== "darwin")(
    "renders an irot HEIC thumbnail in display orientation",
    async () => {
      const bytes = await readFile(rotatedHeicFixture);
      const type = bytes.indexOf(Buffer.from("irot"));
      bytes[type + 4] = 3;
      const source = join(paths.root, "rotated.heic");
      await writeFile(source, bytes);

      const target = await resolveCardThumbnail({
        saveId: "card-save",
        sourcePath: source,
        width: 64,
        version: "fixture-v1",
      });

      expect(target.path).not.toBe(source);
      const { data, info } = await sharp(await readFile(target.path))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect({ width: info.width, height: info.height }).toEqual({
        width: 64,
        height: 32,
      });
      const pixel = (x: number, y: number) => {
        const offset = (y * info.width + x) * info.channels;
        return [data[offset], data[offset + 1], data[offset + 2]];
      };
      expect(nearChannel(pixel(16, 8), [0, 0, 255])).toBe(true);
      expect(nearChannel(pixel(48, 8), [255, 0, 0])).toBe(true);
      expect(nearChannel(pixel(16, 24), [255, 255, 0])).toBe(true);
      expect(nearChannel(pixel(48, 24), [0, 255, 0])).toBe(true);
    },
  );
});
