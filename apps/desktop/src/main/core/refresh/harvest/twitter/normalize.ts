/// <reference lib="dom" />

export function inPageTwitterNormalize() {
  function pickLargestSrcset(srcset: string): string | undefined {
    const parts = srcset
      .split(",")
      .map((p) => p.trim())
      .map((p) => {
        const [u, sz] = p.split(/\s+/);
        return { u, w: sz ? Number.parseInt(sz, 10) : 0 };
      })
      .filter((p) => p.u);
    if (!parts.length) return undefined;
    parts.sort((a, b) => b.w - a.w);
    return parts[0]?.u;
  }

  /** X serves an original only in the format it was uploaded in, never as WebP, so a WebP link asks for the JPEG. */
  function upgradeTwimgUrl(url: string): string {
    try {
      const u = new URL(url);
      if (u.hostname === "pbs.twimg.com") {
        u.searchParams.set("name", "orig");
        if (u.searchParams.get("format") === "webp") {
          u.searchParams.set("format", "jpg");
        }
        return u.toString();
      }
    } catch {
      /** An unparseable URL is kept as given. */
    }
    return url;
  }

  function httpMediaUrl(url: string | undefined): string | undefined {
    if (url === undefined || !/^https?:\/\//i.test(url)) return undefined;
    /* Avatars can sit inside media containers; they are never tweet media. */
    if (/\/profile_images\//i.test(url)) return undefined;
    return upgradeTwimgUrl(url);
  }

  function parseMetric(label: string | null | undefined): number | undefined {
    if (!label) return undefined;
    /** The suffix must end the word: "48 Bookmarks" is 48, not 48 billion. */
    const m = label.match(/([\d.,]+)\s*(?:([KMB])(?![a-z]))?/i);
    if (!m?.[1]) {
      return undefined;
    }
    const num = Number.parseFloat(m[1].replaceAll(",", ""));
    if (!Number.isFinite(num)) {
      return undefined;
    }
    const suffix = (m[2] ?? "").toUpperCase();
    const mult =
      suffix === "K"
        ? 1000
        : suffix === "M"
          ? 1_000_000
          : suffix === "B"
            ? 1_000_000_000
            : 1;
    return Math.round(num * mult);
  }

  function metricFromTestid(root: Element, testid: string): number | undefined {
    const el = root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    if (!el) return undefined;
    const label =
      el.getAttribute("aria-label") ??
      el.closest("[role='button']")?.getAttribute("aria-label") ??
      el.textContent ??
      "";
    return parseMetric(label);
  }

  function readDuration(video: HTMLVideoElement | null): number | undefined {
    if (!video) return undefined;
    const d = video.duration;
    return Number.isFinite(d) && d > 0 ? Math.round(d) : undefined;
  }

  return {
    pickLargestSrcset,
    upgradeTwimgUrl,
    httpMediaUrl,
    parseMetric,
    metricFromTestid,
    readDuration,
  };
}
