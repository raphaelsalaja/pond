import { GITHUB_REPO_PATTERN, sourceIdFromUrl } from "@pond/schema/sources";

export { sourceIdFromUrl };

/** Substack's share links wrap the publication's own post address. */
const OPEN_SUBSTACK_POST =
  /^open\.substack\.com\/pub\/([a-z0-9-]+)\/p\/([A-Za-z0-9_-]+)\/?$/i;

/** Twitter's old mobile hosts serve the same posts and profiles. */
const TWITTER_MOBILE_HOST = /^mobile\.(x\.com|twitter\.com)$/;

export function normalizeUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.hash = "";
    url.hostname = url.hostname.replace(TWITTER_MOBILE_HOST, "$1");
    for (const key of Array.from(url.searchParams.keys())) {
      if (
        key.startsWith("utm_") ||
        key === "fbclid" ||
        key === "igshid" ||
        key === "si"
      ) {
        url.searchParams.delete(key);
      }
    }
    const repo = GITHUB_REPO_PATTERN.exec(url.href)?.[1];
    /** GitHub repo names are case-insensitive, so every spelling of a repo lands on one save. */
    if (repo) return `https://github.com/${repo.toLowerCase()}`;
    const shared = OPEN_SUBSTACK_POST.exec(`${url.host}${url.pathname}`);
    if (shared) return `https://${shared[1]}.substack.com/p/${shared[2]}`;
    return url.toString();
  } catch {
    return rawUrl;
  }
}
