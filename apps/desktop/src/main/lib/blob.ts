import { open } from "node:fs/promises";
import { extname, join } from "node:path";
import type { TxSaveFile } from "@pond/schema/tx";
import { libraryFilename } from "@shared/file-format";
import {
  assignHarvestedFilenames,
  harvestedFilename,
} from "@shared/save-file-names";
import log from "electron-log/main.js";
import pLimit from "p-limit";
import {
  DownloadSizeError,
  fetchDownload,
  fileNameOf,
  MAX_FILE_BYTES,
} from "./download-transfer";
import type {
  DownloadedFile,
  MediaFetcher,
  TransferOptions,
} from "./download-transfer";
import { loadSharp } from "./sharp";

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;

interface FetchMediaOptions extends TransferOptions {
  fileCount?: number;
  imageMaxBytes?: number | null;
  fetcher?: MediaFetcher;
  /** Fetches through the harvest session, whose cookies hold a bot challenge the harvest window already solved. */
  challengeFetcher?: MediaFetcher;
}

/**
 * `too_large` is permanent too; it is kept apart so the failure can say why.
 * `not_media` is a web page where a media file should be: a wrong link, or a block that names itself in no header.
 */
type BlobMiss =
  | "transient"
  | "permanent"
  | "challenged"
  | "too_large"
  | "not_media";

const WEB_PAGE_MIMES = new Set(["text/html", "application/xhtml+xml"]);

function classifyHttpStatus(status: number): BlobMiss {
  if (status === 408 || status === 425 || status === 429) return "transient";
  if (status >= 500) return "transient";
  return "permanent";
}

/** Vercel and Cloudflare mark challenge pages with these headers; a bare request gets the same challenge on every retry. */
function isBotChallenge(response: Response): boolean {
  return (
    response.headers.get("x-vercel-mitigated") === "challenge" ||
    response.headers.get("cf-mitigated") === "challenge"
  );
}

function classifyMiss(response: Response): BlobMiss {
  return isBotChallenge(response)
    ? "challenged"
    : classifyHttpStatus(response.status);
}

type MediaFetchOutcome = { file: TxSaveFile } | { miss: BlobMiss };

/** A batch download that is already on disk, hashed while it streamed. */
export interface StagedMediaFile extends DownloadedFile {
  filename: string;
  mimeType?: string;
}

type StagedFetchOutcome = { file: StagedMediaFile } | { miss: BlobMiss };

interface MediaBatchOptions extends FetchMediaOptions {
  /** Where downloads are written. The caller owns the folder and removes it. */
  stagingDir: string;
}

export interface MediaBatchRequest {
  url: string;
  directFile?: boolean;
  filename?: string;
  mimeType?: string | null;
}

interface MediaBatchEntry {
  url: string;
  file: StagedMediaFile | null;
  miss?: BlobMiss;
  directFile?: boolean;
}

function extensionFor(mimeType: string | null, url: string): string {
  const fromUrl = extname(new URL(url).pathname).toLowerCase();
  if (fromUrl) return fromUrl;
  if (!mimeType) return ".bin";
  if (mimeType.includes("jpeg")) return ".jpg";
  if (mimeType.includes("png")) return ".png";
  if (mimeType.includes("gif")) return ".gif";
  if (mimeType.includes("webp")) return ".webp";
  if (mimeType.includes("avif")) return ".avif";
  if (mimeType.includes("mp4")) return ".mp4";
  if (mimeType.includes("webm")) return ".webm";
  if (mimeType.includes("quicktime")) return ".mov";
  if (mimeType.includes("svg")) return ".svg";
  if (mimeType.includes("icon")) return ".ico";
  return ".bin";
}

function kindFor(mimeType: string | null): "image" | "video" | "other" {
  if (!mimeType) return "other";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  return "other";
}

async function downloadMedia(
  mediaUrl: string,
  index: number,
  options: Omit<FetchMediaOptions, "challengeFetcher"> & {
    fetcher?: MediaFetcher;
    destination: string;
  },
  maxBytes = MAX_DOWNLOAD_BYTES,
): Promise<Awaited<ReturnType<typeof fetchDownload>> | { miss: BlobMiss }> {
  try {
    return await fetchDownload({
      url: mediaUrl,
      fileIndex: index + 1,
      fileCount: options.fileCount ?? 1,
      maxBytes,
      ...options,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    log.warn("[pond blob] fetch failed", mediaUrl, error);
    return {
      miss: error instanceof DownloadSizeError ? "too_large" : "transient",
    };
  }
}

/**
 * X serves a photo's original only in the format it was uploaded in, so a stored link can name one X refuses.
 * The other original comes next, then the large size in the stored format, which X serves for every photo.
 */
function twimgOriginalFallbacks(url: string): Array<string> {
  const stored = URL.parse(url);
  const format = stored?.searchParams.get("format");
  if (
    !stored ||
    !format ||
    stored.hostname !== "pbs.twimg.com" ||
    !stored.pathname.startsWith("/media/") ||
    stored.searchParams.get("name") !== "orig"
  ) {
    return [];
  }
  const variant = (as: string, name: string): string => {
    const next = new URL(stored);
    next.searchParams.set("format", as);
    next.searchParams.set("name", name);
    return next.toString();
  };
  return [
    ...["jpg", "png"].flatMap((as) =>
      as === format ? [] : [variant(as, "orig")],
    ),
    variant(format, "large"),
  ];
}

/** Only a variant X says is gone gives way to the next, so a busy server never costs a Save its original. */
async function fetchMediaToStagedFile(
  media: MediaBatchRequest,
  index: number,
  options: MediaBatchOptions,
): Promise<StagedFetchOutcome> {
  let outcome = await fetchUrlToStagedFile(media, index, options);
  for (const url of twimgOriginalFallbacks(media.url)) {
    if (!("miss" in outcome) || outcome.miss !== "permanent") break;
    outcome = await fetchUrlToStagedFile({ ...media, url }, index, options);
  }
  return outcome;
}

async function fetchUrlToStagedFile(
  media: MediaBatchRequest,
  index: number,
  options: MediaBatchOptions,
): Promise<StagedFetchOutcome> {
  const mediaUrl = media.url;
  const maxBytes = media.directFile ? MAX_FILE_BYTES : MAX_DOWNLOAD_BYTES;
  const { challengeFetcher, stagingDir, ...transfer } = options;
  const destination = join(stagingDir, `download-${index}`);
  let result = await downloadMedia(
    mediaUrl,
    index,
    { ...transfer, destination },
    maxBytes,
  );
  if ("miss" in result) return result;
  if (!result.file && challengeFetcher && isBotChallenge(result.response)) {
    log.info("[pond blob] bot challenge, retrying in the harvest session", {
      url: mediaUrl,
      status: result.response.status,
    });
    result = await downloadMedia(
      mediaUrl,
      index,
      { ...transfer, destination, fetcher: challengeFetcher },
      maxBytes,
    );
    if ("miss" in result) return result;
  }
  const { response: res, file: downloaded } = result;
  if (!downloaded) return { miss: classifyMiss(res) };
  const responseMime =
    res.headers.get("content-type")?.split(";")[0]?.trim() ?? null;
  if (
    !media.directFile &&
    WEB_PAGE_MIMES.has(responseMime?.toLowerCase() ?? "")
  ) {
    log.warn("[pond blob] web page instead of media", mediaUrl);
    return { miss: "not_media" };
  }
  const capturedMime = media.mimeType?.split(";")[0]?.trim() || null;
  const mime = responseMime ?? capturedMime;

  const ext = extensionFor(mime, mediaUrl);
  const kind = kindFor(mime);
  if (media.directFile) {
    const named = libraryFilename(
      media.filename ?? fileNameOf(res.url || mediaUrl, res.headers),
    );
    const typed = typedDirectFile(
      named,
      mime,
      await readFileHead(downloaded.path),
    );
    const file: StagedMediaFile = { ...downloaded, filename: typed.filename };
    if (typed.mimeType) file.mimeType = typed.mimeType;
    return { file };
  }

  const file: StagedMediaFile = {
    ...downloaded,
    filename: nameFor(kind, ext, index),
  };
  if (mime) file.mimeType = mime;
  return { file };
}

/** Enough leading bytes for every signature `sniffFileType` checks. */
const SNIFF_BYTES = 16;

async function readFileHead(path: string): Promise<Buffer> {
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const GENERIC_MIMES = new Set([
  "application/octet-stream",
  "binary/octet-stream",
  "application/binary",
  "application/x-download",
  "application/force-download",
]);

/** Signatures for the files a link most often serves without a usable name or type. */
function sniffFileType(
  bytes: Buffer,
): { mimeType: string; extension: string } | null {
  const ascii = (start: number, end: number) =>
    bytes.subarray(start, end).toString("latin1");
  if (ascii(0, 5) === "%PDF-") {
    return { mimeType: "application/pdf", extension: "pdf" };
  }
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  if (ascii(0, 4) === "GIF8") {
    return { mimeType: "image/gif", extension: "gif" };
  }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    return { mimeType: "image/webp", extension: "webp" };
  }
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (brand === "qt  ") {
      return { mimeType: "video/quicktime", extension: "mov" };
    }
    if (/^(?:heic|heix|mif1|msf1)$/.test(brand)) {
      return { mimeType: "image/heic", extension: "heic" };
    }
    return { mimeType: "video/mp4", extension: "mp4" };
  }
  if (ascii(0, 4) === "PK\u0003\u0004") {
    return { mimeType: "application/zip", extension: "zip" };
  }
  return null;
}

/**
 * Object stores often serve a file as `octet-stream` from a URL with no extension.
 * When neither the name nor the header says what the file is, its first bytes do.
 */
export interface TypedDirectFile {
  filename: string;
  mimeType: string | null;
}

export function typedDirectFile(
  filename: string,
  mimeType: string | null,
  bytes: Buffer,
): TypedDirectFile {
  const lower = mimeType?.toLowerCase() ?? null;
  const generic = lower === null || GENERIC_MIMES.has(lower);
  if (!generic) return { filename, mimeType };
  const untyped =
    !/\.[a-z0-9]{1,8}$/i.test(filename) || /\.bin$/i.test(filename);
  if (!untyped) return { filename, mimeType };
  const sniffed = sniffFileType(bytes);
  if (!sniffed) return { filename, mimeType };
  const stem = filename.replace(/\.bin$/i, "");
  return {
    filename: `${stem}.${sniffed.extension}`,
    mimeType: sniffed.mimeType,
  };
}

function nameFor(
  kind: "image" | "video" | "other",
  ext: string,
  index: number,
): string {
  if (kind === "video") return harvestedFilename("video", index, ext);
  return harvestedFilename("image", index, ext);
}

const ICO_HEADER = Buffer.from([0x00, 0x00, 0x01, 0x00]);
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const ICO_ENTRY_BYTES = 16;

/** Sites serve broken bytes under an image content type, so decode the pixels instead of trusting the header. */
export async function isReadableImage(buf: Buffer): Promise<boolean> {
  const sharp = await loadSharp();
  if (buf.subarray(0, 4).equals(ICO_HEADER)) return isReadableIco(buf);
  try {
    await sharp(buf).stats();
    return true;
  } catch {
    return false;
  }
}

/** sharp has no ICO decoder, so only entry bounds and embedded PNG entries can be checked. */
async function isReadableIco(buf: Buffer): Promise<boolean> {
  if (buf.byteLength < 6) return false;
  const count = buf.readUInt16LE(4);
  if (count === 0 || buf.byteLength < 6 + count * ICO_ENTRY_BYTES) {
    return false;
  }
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * ICO_ENTRY_BYTES;
    const size = buf.readUInt32LE(entry + 8);
    const offset = buf.readUInt32LE(entry + 12);
    if (size === 0 || offset + size > buf.byteLength) return false;
    const payload = buf.subarray(offset, offset + size);
    if (
      payload.subarray(0, 8).equals(PNG_SIGNATURE) &&
      !(await isReadableImage(payload))
    ) {
      return false;
    }
  }
  return true;
}

/** `absent` means the server answered and has no usable image there. A refusal such as 403 is permanent but not absent. */
type SmallImageOutcome =
  | { file: TxSaveFile }
  | { miss: BlobMiss; absent?: boolean };

const ABSENT: SmallImageOutcome = { miss: "permanent", absent: true };

async function fetchSmallImageToTxFile(
  imageUrl: string,
  baseName: string,
  fetcher: typeof fetch = fetch,
): Promise<SmallImageOutcome> {
  let res: Response;
  try {
    res = await fetcher(imageUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    log.warn(`[pond blob] ${baseName} fetch failed`, imageUrl, error);
    return { miss: "transient" };
  }
  if (!res.ok) {
    log.warn(`[pond blob] ${baseName} non-2xx`, res.status, imageUrl);
    if (res.status === 404 || res.status === 410) return ABSENT;
    return { miss: classifyHttpStatus(res.status) };
  }

  const contentLength = Number(res.headers.get("content-length") ?? 0);
  if (contentLength > MAX_AVATAR_BYTES) {
    log.warn(
      `[pond blob] ${baseName} too big, skipping`,
      contentLength,
      imageUrl,
    );
    return ABSENT;
  }

  let buf: Buffer;
  try {
    buf = Buffer.from(await res.arrayBuffer());
  } catch (error) {
    log.warn(`[pond blob] ${baseName} body read failed`, imageUrl, error);
    return { miss: "transient" };
  }
  if (buf.byteLength > MAX_AVATAR_BYTES) {
    log.warn(
      `[pond blob] ${baseName} declared size mismatch, skipping`,
      buf.byteLength,
      imageUrl,
    );
    return ABSENT;
  }

  const mime = res.headers.get("content-type")?.split(";")[0]?.trim() ?? null;
  if (mime && !mime.startsWith("image/")) {
    log.warn(`[pond blob] ${baseName} not an image, skipping`, mime, imageUrl);
    return ABSENT;
  }

  if (!(await isReadableImage(buf))) {
    log.warn(`[pond blob] ${baseName} not a readable image`, imageUrl);
    return ABSENT;
  }

  const ext = extensionFor(mime, imageUrl);
  return {
    file: {
      filename: `${baseName}${ext}`,
      bytes: buf,
      mimeType: mime ?? undefined,
    },
  };
}

export function fetchAvatarToTxFile(
  avatarUrl: string,
): Promise<MediaFetchOutcome> {
  return fetchSmallImageToTxFile(avatarUrl, "avatar");
}

export function fetchSourceIconToTxFile(
  iconUrl: string,
  fetcher?: typeof fetch,
): Promise<SmallImageOutcome> {
  return fetchSmallImageToTxFile(iconUrl, "source-icon", fetcher);
}

/**
 * Downloads a batch into `options.stagingDir`. Each entry holds a path, never the bytes,
 * so a batch of large files costs disk space rather than memory while it waits for the rest.
 */
export async function fetchMediaBatch(
  inputs: Array<MediaBatchRequest>,
  options: MediaBatchOptions,
): Promise<Array<MediaBatchEntry>> {
  const unique: Array<MediaBatchRequest> = [];
  const seen = new Set<string>();
  for (const request of inputs) {
    if (!request.url || seen.has(request.url)) continue;
    seen.add(request.url);
    unique.push(request);
  }
  if (unique.length === 0) return [];

  const limit = pLimit(6);
  const results: Array<MediaBatchEntry> = await Promise.all(
    unique.map((request, i) =>
      limit(async (): Promise<MediaBatchEntry> => {
        try {
          const outcome = await fetchMediaToStagedFile(request, i, {
            ...options,
            fileCount: unique.length,
          });
          return "file" in outcome
            ? {
                url: request.url,
                file: outcome.file,
                directFile: request.directFile,
              }
            : {
                url: request.url,
                file: null,
                miss: outcome.miss,
                directFile: request.directFile,
              };
        } catch (error) {
          if (options.signal?.aborted) {
            throw error;
          }
          log.warn("[pond blob] batch fetch failed", request.url, error);
          return {
            url: request.url,
            file: null,
            miss: "transient",
            directFile: request.directFile,
          };
        }
      }),
    ),
  );

  const named = assignHarvestedFilenames(
    results.map((entry) => (entry.directFile ? null : entry.file)),
  );
  return results.map((entry, index) => {
    const file = entry.directFile ? entry.file : (named[index] ?? null);
    return file ? { ...entry, file } : entry;
  });
}
