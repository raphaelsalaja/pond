const X_HOSTS = new Set(["x.com", "twitter.com"]);

/** `/user/status/123`, and the photo, video and analytics pages under it. */
const STATUS_PATH = /^\/(\w{1,15}|i\/web)\/status\/(\d+)(?:\/|$)/;

export function isXHost(hostname: string): boolean {
  return X_HOSTS.has(hostname.replace(/^(?:www|mobile)\./, ""));
}

/** The post an X address points at, as its canonical address, or nothing when it points at none. */
export function xPostUrl(
  href: string | undefined,
  base?: string,
): string | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (!isXHost(url.hostname)) return null;
  const match = STATUS_PATH.exec(url.pathname);
  return match ? `https://x.com/${match[1]}/status/${match[2]}` : null;
}

/**
 * The post under the pointer on X. Each post is a `role=link` card that names
 * its address in `data-href`, and photos sit under a button, so the browser
 * sees neither a link nor an image there and its own menus can't offer one.
 */
export function xPostAt(target: Element, base: string): string | null {
  let node = target.closest("a[href*='/status/'], [data-href*='/status/']");
  while (node) {
    const href = node.getAttribute("data-href") ?? node.getAttribute("href");
    const url = xPostUrl(href ?? undefined, base);
    if (url) return url;
    node =
      node.parentElement?.closest(
        "a[href*='/status/'], [data-href*='/status/']",
      ) ?? null;
  }
  return null;
}
