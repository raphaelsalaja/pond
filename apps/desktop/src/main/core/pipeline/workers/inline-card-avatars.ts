import { existsSync } from "node:fs";
import { extname } from "node:path";
import type { SaveFile } from "@pond/schema/db";
import type { Capture, CaptureMedia } from "@pond/schema/raw";
import type { TxSaveFile } from "@pond/schema/tx";
import { fetchAvatarToTxFile } from "../../../lib/blob";
import { decodeHeicOnMacIfNeeded } from "../../../lib/heic";
import { loadSharp } from "../../../lib/sharp";
import { saveFile } from "../../../paths";
import { readLibraryMedia } from "../../storage/library-media-storage";
import { mediaFilesByUrl } from "./card-media-files";

export interface InlinedAvatars {
  capture: Capture;
  avatarFile?: TxSaveFile;
  avatarSourceUrl?: string;
  unresolvedCardMedia?: Array<string>;
}

const CARD_IMAGE_LONG_EDGE = 1100;
const CARD_FETCH_MAX_BYTES = 8 * 1024 * 1024;
const CARD_FETCH_TIMEOUT_MS = 30_000;

interface CardImage {
  bytes: Buffer;
  mime: string;
}

type LoadCardImage = (url: string) => Promise<CardImage | null>;

type CardMediaSave = {
  id: string;
  files?: ReadonlyArray<SaveFile> | null;
};

export async function inlineCaptureAvatars(
  capture: Capture,
  save: CardMediaSave,
  loadImage: LoadCardImage = fetchCardImage,
): Promise<InlinedAvatars> {
  const next = structuredClone(capture);
  const sourceUrl = next.author?.avatarUrl;

  const [avatarFile, , unresolvedCardMedia] = await Promise.all([
    inlineAuthorAvatar(next, save),
    inlineQuotedAvatar(next),
    inlineCardMedia(next, save, loadImage),
  ]);

  const inlined: InlinedAvatars = { capture: next };
  if (avatarFile) inlined.avatarFile = avatarFile;
  if (sourceUrl && avatarFile) inlined.avatarSourceUrl = sourceUrl;
  if (unresolvedCardMedia.length > 0) {
    inlined.unresolvedCardMedia = unresolvedCardMedia;
  }
  return inlined;
}

/** An avatar data URL for card rendering, preferring the copy on disk so re-renders work after remote URLs expire. */
export async function inlineAvatarForCard(
  save: { id: string; files: ReadonlyArray<SaveFile> | null },
  url: string,
): Promise<string | null> {
  if (url.startsWith("data:")) return url;
  const file = (save.files ?? []).find((f) => f.kind === "avatar");
  if (file) {
    const read = await readSaveFileBytes(save, file);
    if (read)
      return `data:${read.mime};base64,${read.bytes.toString("base64")}`;
  }
  const fetched = await fetchCardImage(url);
  if (!fetched) return null;
  return bytesToCardDataUrl(fetched.bytes, fetched.mime);
}

async function inlineAuthorAvatar(
  capture: Capture,
  save: CardMediaSave,
): Promise<TxSaveFile | undefined> {
  const author = capture.author;
  if (!author?.avatarUrl) return undefined;
  const fromDisk = await readDiskAvatar(save);
  if (fromDisk) {
    author.avatarUrl = fromDisk;
    return undefined;
  }
  const fetched = await urlToDataUrl(author.avatarUrl);
  if (!fetched) return undefined;
  author.avatarUrl = fetched.dataUrl;
  return fetched.file;
}

async function inlineQuotedAvatar(capture: Capture): Promise<void> {
  const quoted = quotedAuthor(capture);
  if (!quoted?.avatarUrl || quoted.avatarUrl.startsWith("data:")) return;
  const fetched = await urlToDataUrl(quoted.avatarUrl);
  if (fetched) quoted.avatarUrl = fetched.dataUrl;
}

function quotedAuthor(capture: Capture): { avatarUrl?: string } | undefined {
  return capture.quoted?.author;
}

async function inlineCardMedia(
  capture: Capture,
  save: CardMediaSave,
  loadImage: LoadCardImage,
): Promise<Array<string>> {
  const urls = collectCardImageUrls(capture);
  if (urls.length === 0) return [];

  const byPosition = mediaFilesByUrl(capture, save.files ?? []);
  const rewritten = new Map<string, string>();
  await Promise.all(
    urls.map(async (url) => {
      const dataUrl = await resolveCardImage(
        url,
        save,
        byPosition.get(url),
        loadImage,
      );
      if (dataUrl) rewritten.set(url, dataUrl);
    }),
  );
  const unresolved = urls.filter((url) => !rewritten.has(url));
  if (rewritten.size === 0) return unresolved;

  const swap = (url: string | undefined): string | undefined =>
    url ? (rewritten.get(url) ?? url) : undefined;

  if (capture.media) {
    capture.media = capture.media.map((m) => rewriteMedia(m, swap));
  }

  if (capture.quoted?.media) {
    capture.quoted.media = capture.quoted.media.map((m) =>
      rewriteMedia(m, swap),
    );
  }

  for (const card of [capture.card, capture.quoted?.card]) {
    const next = swap(card?.imageUrl);
    if (card && next) card.imageUrl = next;
  }
  return unresolved;
}

function collectCardImageUrls(capture: Capture): Array<string> {
  const urls: Array<string> = [];
  const add = (url: string | undefined) => {
    if (url && isHttpUrl(url)) urls.push(url);
  };
  for (const m of capture.media ?? []) {
    if (m.type === "video") add(m.posterUrl);
    else if (m.type === "image") add(m.url);
  }
  for (const m of capture.quoted?.media ?? []) {
    if (m.type === "video") add(m.posterUrl);
    else if (m.type === "image") add(m.url);
  }
  add(capture.card?.imageUrl);
  add(capture.quoted?.card?.imageUrl);
  return [...new Set(urls)];
}

function rewriteMedia(
  media: CaptureMedia,
  swap: (url: string | undefined) => string | undefined,
): CaptureMedia {
  if (media.type === "video") {
    const posterUrl = swap(media.posterUrl);
    return posterUrl ? { ...media, posterUrl } : media;
  }
  if (media.type === "image") {
    const url = swap(media.url);
    return url ? { ...media, url } : media;
  }
  return media;
}

async function resolveCardImage(
  url: string,
  save: CardMediaSave,
  positional: SaveFile | undefined,
  loadImage: LoadCardImage,
): Promise<string | null> {
  const fromDisk =
    (await readDiskBySourceUrl(save, url)) ??
    (positional ? await readSaveFileBytes(save, positional) : null);
  if (fromDisk) return bytesToCardDataUrl(fromDisk.bytes, fromDisk.mime);

  const remote = await loadRemoteCardImage(url, loadImage);
  return remote ? bytesToCardDataUrl(remote.bytes, remote.mime) : null;
}

/** X's medium size is up to 1,200 px and covers a card. An image it doesn't cover is small, so its original costs little and keeps the card as sharp. */
async function loadRemoteCardImage(
  url: string,
  loadImage: LoadCardImage,
): Promise<CardImage | null> {
  const mediumUrl = twimgMedium(url);
  const medium = mediumUrl ? await loadImage(mediumUrl) : null;
  if (medium && (await coversCard(medium.bytes))) return medium;
  for (const candidate of twimgCandidates(url)) {
    const fetched = await loadImage(candidate);
    if (fetched) return fetched;
  }
  return medium;
}

async function coversCard(bytes: Buffer): Promise<boolean> {
  const sharp = await loadSharp();
  try {
    const { width, height } = await sharp(bytes).metadata();
    return Math.max(width, height) >= CARD_IMAGE_LONG_EDGE;
  } catch {
    return false;
  }
}

function isTwimgOriginal(url: URL): boolean {
  return (
    url.hostname === "pbs.twimg.com" && url.searchParams.get("name") === "orig"
  );
}

function twimgMedium(url: string): string | null {
  const medium = URL.parse(url);
  if (!medium || !isTwimgOriginal(medium)) return null;
  medium.searchParams.set("name", "medium");
  return medium.toString();
}

function twimgCandidates(url: string): Array<string> {
  const out = [url];
  try {
    const u = new URL(url);
    if (!isTwimgOriginal(u)) return out;
    const large = new URL(url);
    large.searchParams.set("name", "large");
    out.push(large.toString());
    const plain = new URL(url);
    plain.searchParams.delete("name");
    out.push(plain.toString());
  } catch {
    return out;
  }
  return out;
}

async function fetchCardImage(url: string): Promise<CardImage | null> {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(CARD_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const mime = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (mime && !mime.startsWith("image/")) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > CARD_FETCH_MAX_BYTES) {
      return null;
    }
    return { bytes, mime: mime || "image/jpeg" };
  } catch {
    return null;
  }
}

async function bytesToCardDataUrl(
  bytes: Buffer,
  mime: string,
): Promise<string | null> {
  const sharp = await loadSharp();
  try {
    const decoded = await decodeHeicOnMacIfNeeded(bytes, CARD_IMAGE_LONG_EDGE);
    const pipeline = sharp(decoded ?? bytes, { failOn: "none" });
    const meta = await pipeline.metadata();
    if ((meta.pages ?? 1) > 1) {
      if (bytes.byteLength > CARD_FETCH_MAX_BYTES) return null;
      return `data:${mime || "image/gif"};base64,${bytes.toString("base64")}`;
    }
    const { data } = await pipeline
      .resize(CARD_IMAGE_LONG_EDGE, CARD_IMAGE_LONG_EDGE, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return `data:image/jpeg;base64,${data.toString("base64")}`;
  } catch {
    if (bytes.byteLength > 500_000) return null;
    const fallback = mime.startsWith("image/") ? mime : "image/jpeg";
    return `data:${fallback};base64,${bytes.toString("base64")}`;
  }
}

async function readDiskBySourceUrl(
  save: CardMediaSave,
  url: string,
): Promise<{ bytes: Buffer; mime: string } | null> {
  const file = (save.files ?? []).find((f) => f.sourceUrl === url);
  if (!file) return null;
  return readSaveFileBytes(save, file);
}

async function readDiskAvatar(save: CardMediaSave): Promise<string | null> {
  const file = (save.files ?? []).find((f) => f.kind === "avatar");
  if (!file) return null;
  const read = await readSaveFileBytes(save, file);
  if (!read) return null;
  return `data:${read.mime};base64,${read.bytes.toString("base64")}`;
}

async function readSaveFileBytes(
  save: { id: string },
  file: SaveFile,
): Promise<{ bytes: Buffer; mime: string } | null> {
  const path = saveFile(save.id, file.path);
  if (!existsSync(path)) return null;
  try {
    const bytes = await readLibraryMedia(path);
    return {
      bytes,
      mime: file.mimeType || mimeFromExt(extname(file.path)),
    };
  } catch {
    return null;
  }
}

async function urlToDataUrl(
  url: string,
): Promise<{ dataUrl: string; file: TxSaveFile } | null> {
  if (url.startsWith("data:")) return null;
  const outcome = await fetchAvatarToTxFile(url);
  if (!("file" in outcome)) return null;
  const mime = outcome.file.mimeType ?? "image/jpeg";
  const bytes = Buffer.from(outcome.file.bytes);
  return {
    dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
    file: outcome.file,
  };
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function mimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    default:
      return "image/jpeg";
  }
}
