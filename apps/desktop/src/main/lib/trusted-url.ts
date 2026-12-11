/** Pond's own pages: the dev server, the packaged renderer and `pond://`. Hidden scraper and render windows load anything else. */
export function isPondPageUrl(url: string): boolean {
  if (!url) return false;
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl && url.startsWith(devUrl)) return true;
  return url.startsWith("file://") || url.startsWith("pond://");
}
