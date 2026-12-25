import { createHash } from "node:crypto";
import { existsSync, renameSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import log from "electron-log/main.js";
import type sharp from "sharp";
import type { Metadata } from "sharp";
import { eagleFormatGroup } from "../../shared/eagle-formats";
import { THUMBNAIL_CACHE_VERSION } from "../../shared/media-index";
import { thumbnailSidecarCandidates } from "../../shared/save-file-names";
import { electronApi } from "../electron-api";
import { decodeHeicOnMacIfNeeded } from "../lib/heic";
import { loadSharp } from "../lib/sharp";
import {
  createThumbnailScheduler,
  isIsoBaseMediaHeader,
  isRasterImageHeader,
  thumbnailKindForExtension,
} from "../lib/thumbnail";
import type { ThumbnailKind, ThumbnailPriority } from "../lib/thumbnail";
import { saveDir, thumbnailCacheRoot } from "../paths";
import { extractOfficePreview } from "./office-preview";
import { extractRawPreviewJpeg } from "./raw-preview";
import {
  libraryMediaMetadata,
  readLibraryMedia,
  readLibraryMediaRange,
  writeLibraryMedia,
} from "./storage/library-media-storage";
import { hasCachedThumbnail, thumbnailSaveDirName } from "./thumbnail-cache";

const WEBP_QUALITY = 78;
const MAX_CONCURRENT = 4;

const inflight = new Map<string, Promise<string | null>>();

const scheduler = createThumbnailScheduler(MAX_CONCURRENT);

interface ThumbnailRequest {
  saveId: string;
  sourcePath: string;
  width: number;
  version: string | null;
  priority?: ThumbnailPriority;
}

type ThumbnailOutput = { width: number; out: string };

export async function getOrCreateThumbnail(
  req: ThumbnailRequest,
): Promise<{ path: string } | null> {
  const exact = lookupExactCachedThumbnail(req);
  if (exact) return exact;

  const { saveId, sourcePath, width } = req;
  const version = await resolveVersion(sourcePath, req.version);
  if (!version) return null;
  const dir = join(thumbnailCacheRoot(), thumbnailSaveDirName(saveId));
  const out = thumbnailOutput(dir, saveId, sourcePath, version, width);

  if (hasCachedThumbnail(out)) return { path: out };
  const legacy = legacyThumbnailOutput(dir, sourcePath, version, width);
  const migrated = migrateLegacyThumbnail(legacy, out);
  if (migrated) return migrated;

  const existing = inflight.get(out);
  if (existing) {
    const done = await existing;
    return done ? { path: done } : null;
  }

  const kind = await detectThumbnailKind(sourcePath);
  if (!kind) return null;
  const task = generate(
    out,
    dir,
    sourcePath,
    width,
    kind,
    req.priority ?? "foreground",
  );
  inflight.set(out, task);
  try {
    const done = await task;
    return done ? { path: done } : null;
  } finally {
    inflight.delete(out);
  }
}

function lookupExactCachedThumbnail(req: {
  saveId: string;
  sourcePath: string;
  width: number;
  version: string | null;
}): { path: string } | null {
  if (!req.version) return null;
  const dir = join(thumbnailCacheRoot(), thumbnailSaveDirName(req.saveId));
  const out = thumbnailOutput(
    dir,
    req.saveId,
    req.sourcePath,
    req.version,
    req.width,
  );
  if (hasCachedThumbnail(out)) return { path: out };
  const legacy = legacyThumbnailOutput(
    dir,
    req.sourcePath,
    req.version,
    req.width,
  );
  return migrateLegacyThumbnail(legacy, out);
}

/** A versionless URL can outlive its file, so only a versioned thumbnail is immutable. */
export async function resolveCardThumbnail(req: {
  saveId: string;
  sourcePath: string;
  width: number;
  version: string | null;
}): Promise<{ path: string; immutable: boolean }> {
  const thumb = await getOrCreateThumbnail({ ...req, priority: "visible" });
  return thumb
    ? { path: thumb.path, immutable: req.version !== null }
    : { path: req.sourcePath, immutable: false };
}

async function generate(
  out: string,
  dir: string,
  sourcePath: string,
  width: number,
  kind: ThumbnailKind,
  priority: ThumbnailPriority,
): Promise<string | null> {
  const results = await generateMany(
    [{ out, width }],
    dir,
    sourcePath,
    kind,
    priority,
  );
  return results.get(out) ?? null;
}

async function generateMany(
  outputs: ReadonlyArray<ThumbnailOutput>,
  dir: string,
  sourcePath: string,
  kind: ThumbnailKind,
  priority: ThumbnailPriority,
): Promise<Map<string, string>> {
  return scheduler.run(priority, async () => {
    const results = new Map<string, string>();
    try {
      const missing = outputs.filter(({ out }) => {
        if (!existsSync(out)) return true;
        results.set(out, out);
        return false;
      });
      if (missing.length === 0) return results;

      const maxWidth = Math.max(...missing.map(({ width }) => width));
      const source = await thumbnailPipeline(sourcePath, maxWidth, kind);
      if (!source) return results;
      const { pipeline } = source;

      await mkdir(dir, { recursive: true });
      for (const { out, width } of missing) {
        try {
          const bytes = await pipeline
            .clone()
            .resize({ width, fit: "inside", withoutEnlargement: true })
            .webp({ quality: WEBP_QUALITY })
            .toBuffer();
          try {
            await writeLibraryMedia(out, bytes);
          } finally {
            bytes.fill(0);
          }
          results.set(out, out);
        } catch (error) {
          log.warn("[pond thumbnail] width failed", sourcePath, width, error);
        }
      }
      return results;
    } catch (error) {
      log.warn("[pond thumbnail] generate failed", sourcePath, error);
      return results;
    }
  });
}

async function thumbnailPipeline(
  sourcePath: string,
  width: number,
  kind: ThumbnailKind,
): Promise<{
  pipeline: ReturnType<typeof sharp>;
  metadata: Metadata;
} | null> {
  const sharp = await loadSharp();
  if (kind === "native") {
    const imported = await importedThumbnailSidecarPipeline(sourcePath);
    if (imported) return imported;
  }
  if (kind === "native") {
    return nativeThumbnailPipeline(sourcePath, width);
  }
  try {
    const pipeline = sharp(sourcePath, { failOn: "none", pages: 1 });
    return { pipeline, metadata: await pipeline.metadata() };
  } catch {
    return kind === "sharp-or-native"
      ? nativeThumbnailPipeline(sourcePath, width)
      : null;
  }
}

async function detectThumbnailKind(
  sourcePath: string,
): Promise<ThumbnailKind | null> {
  const ext = extname(sourcePath).toLowerCase();
  const extensionKind = thumbnailKindForExtension(ext);
  if (extensionKind && extensionKind !== "native") return extensionKind;
  try {
    const header = await readFileHeader(sourcePath);
    if (!isRasterImageHeader(header)) return extensionKind;
    return isIsoBaseMediaHeader(header) ? "native" : "sharp";
  } catch {
    return extensionKind;
  }
}

async function resolveVersion(
  sourcePath: string,
  version: string | null,
): Promise<string | null> {
  if (version) return version;
  try {
    const [source, media] = await Promise.all([
      stat(sourcePath),
      libraryMediaMetadata(sourcePath),
    ]);
    return `${Math.round(source.mtimeMs)}-${media.originalSize}`;
  } catch {
    return null;
  }
}

function thumbnailOutput(
  dir: string,
  saveId: string,
  sourcePath: string,
  version: string,
  width: number,
): string {
  const key = createHash("sha1")
    .update(
      `${saveId}|${thumbnailSourceKey(saveId, sourcePath)}|${version}|${width}|webp|${THUMBNAIL_CACHE_VERSION}`,
    )
    .digest("hex")
    .slice(0, 20);
  return join(dir, `${key}.webp`);
}

function thumbnailSourceKey(saveId: string, sourcePath: string): string {
  const saveRelative = relative(saveDir(saveId), sourcePath);
  const outside =
    saveRelative === "" ||
    saveRelative === ".." ||
    saveRelative.startsWith(`..${sep}`) ||
    isAbsolute(saveRelative);
  return outside ? sourcePath : saveRelative;
}

function legacyThumbnailOutput(
  dir: string,
  sourcePath: string,
  version: string,
  width: number,
): string {
  const key = createHash("sha1")
    .update(`${sourcePath}|${version}|${width}|webp|${THUMBNAIL_CACHE_VERSION}`)
    .digest("hex")
    .slice(0, 20);
  return join(dir, `${key}.webp`);
}

function migrateLegacyThumbnail(
  legacy: string,
  out: string,
): { path: string } | null {
  if (!hasCachedThumbnail(legacy)) return null;
  try {
    renameSync(legacy, out);
    return { path: out };
  } catch {
    return { path: legacy };
  }
}

async function nativeThumbnailPipeline(
  sourcePath: string,
  width: number,
): Promise<{
  pipeline: ReturnType<typeof sharp>;
  metadata: Metadata;
} | null> {
  const sharp = await loadSharp();
  const imported = await importedThumbnailSidecarPipeline(sourcePath);
  if (imported) return imported;
  const heic = await decodeHeicOnMacIfNeeded(sourcePath, width);
  if (heic) {
    const pipeline = sharp(heic);
    return { pipeline, metadata: await pipeline.metadata() };
  }
  const raw = await rawThumbnailPipeline(sourcePath);
  if (raw) return raw;
  const native = await osNativeThumbnail(sourcePath, width);
  if (native) return native;
  return officeThumbnailPipeline(sourcePath);
}

async function importedThumbnailSidecarPipeline(sourcePath: string): Promise<{
  pipeline: ReturnType<typeof sharp>;
  metadata: Metadata;
} | null> {
  const sharp = await loadSharp();
  for (const name of thumbnailSidecarCandidates(sourcePath)) {
    const sidecarPath = join(dirname(sourcePath), name);
    if (!existsSync(sidecarPath)) continue;
    try {
      const pipeline = sharp(await readLibraryMedia(sidecarPath), {
        failOn: "none",
      });
      return { pipeline, metadata: await pipeline.metadata() };
    } catch {
      /** An unreadable sidecar falls through to the next candidate. */
    }
  }
  return null;
}

async function rawThumbnailPipeline(sourcePath: string): Promise<{
  pipeline: ReturnType<typeof sharp>;
  metadata: Metadata;
} | null> {
  const sharp = await loadSharp();
  const extension = extname(sourcePath).toLowerCase().replace(/^\./, "");
  if (eagleFormatGroup(extension) !== "rawImage") return null;
  try {
    const jpeg = extractRawPreviewJpeg(await readLibraryMedia(sourcePath));
    if (!jpeg) return null;
    const pipeline = sharp(jpeg, { failOn: "none" });
    return { pipeline, metadata: await pipeline.metadata() };
  } catch {
    return null;
  }
}

async function officeThumbnailPipeline(sourcePath: string): Promise<{
  pipeline: ReturnType<typeof sharp>;
  metadata: Metadata;
} | null> {
  const sharp = await loadSharp();
  const preview = await extractOfficePreview(sourcePath);
  if (!preview) return null;
  try {
    const pipeline = sharp(preview, { failOn: "none" });
    return { pipeline, metadata: await pipeline.metadata() };
  } catch {
    return null;
  }
}

async function osNativeThumbnail(
  sourcePath: string,
  width: number,
): Promise<{
  pipeline: ReturnType<typeof sharp>;
  metadata: Metadata;
} | null> {
  const sharp = await loadSharp();
  if (process.platform !== "darwin" && process.platform !== "win32") {
    return null;
  }
  const nativeImage = electronApi.nativeImage;
  if (!nativeImage?.createThumbnailFromPath) return null;
  const image = await nativeImage.createThumbnailFromPath(sourcePath, {
    width,
    height: width,
  });
  if (image.isEmpty()) return null;
  const nativePipeline = sharp(image.toPNG(), { failOn: "none" });
  return {
    pipeline: nativePipeline,
    metadata: await nativePipeline.metadata(),
  };
}

async function readFileHeader(sourcePath: string): Promise<Buffer> {
  const { originalSize } = await libraryMediaMetadata(sourcePath);
  const chunks: Array<Buffer> = [];
  for await (const chunk of readLibraryMediaRange({
    path: sourcePath,
    start: 0,
    endExclusive: Math.min(originalSize, 12),
  })) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
