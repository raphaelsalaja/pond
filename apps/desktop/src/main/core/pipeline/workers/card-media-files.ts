import type { SaveFile } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";

/**
 * The downloaded copy of each post image and video poster, keyed by its link and
 * found by its place among its own kind, the way they are written: `media-2.jpg`
 * for the second image, `poster-2.jpg` for the second video's poster. Older
 * downloads have no source URL, and signed CDN links (Threads, Instagram) expire.
 */
export function mediaFilesByUrl(
  capture: Capture,
  files: ReadonlyArray<SaveFile>,
): Map<string, SaveFile> {
  const out = new Map<string, SaveFile>();
  let images = 0;
  let videos = 0;
  for (const m of capture.media ?? []) {
    if (m.type !== "image" && m.type !== "video") continue;
    const video = m.type === "video";
    const place = video ? ++videos : ++images;
    const url = video ? m.posterUrl : m.url;
    if (!url) continue;
    const kind = video ? "poster" : "image";
    const stem = `${video ? "poster" : "media"}-${place}.`;
    const file = files.find((f) => f.kind === kind && f.path.startsWith(stem));
    if (file) out.set(url, file);
  }
  return out;
}
