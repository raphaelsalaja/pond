/** The repository a page shows, as GitHub names it in its meta. */
const NWO_META = 'meta[name="octolytics-dimension-repository_nwo"]';

/** What the repository reader reads from a page's head. */
const HEAD_META = [
  NWO_META,
  'meta[name="octolytics-dimension-repository_public"]',
  'meta[property="og:image"]',
  'meta[name="og:image"]',
].join(", ");

const COUNT_KEYS = ["stargazerCount", "forksCount"] as const;

/** The star and fork counts the page's embedded data holds, which GitHub's generated card draws. */
function countsScript(doc: Document): string {
  const counts: Record<string, number> = {};
  const scripts = doc.querySelectorAll('script[type="application/json"]');
  for (const key of COUNT_KEYS) {
    const pattern = new RegExp(`"${key}":(\\d+)`);
    for (const script of scripts) {
      const hit = pattern.exec(script.textContent ?? "")?.[1];
      if (hit) {
        counts[key] = Number(hit);
        break;
      }
    }
  }
  if (Object.keys(counts).length === 0) return "";
  return `<script type="application/json">${JSON.stringify(counts)}</script>`;
}

function aboutSection(doc: Document): Element | null {
  for (const heading of doc.querySelectorAll("h2")) {
    if (heading.textContent?.trim() === "About") return heading.parentElement;
  }
  return null;
}

/**
 * The Seed for a star clicked on the starred repository's own page: the parts
 * of the page Pond's repository reader reads, the head's repository meta, the
 * About section and the README, so the Seed stays a small share of the page.
 * A star clicked on another page, such as a list of repositories, has none.
 * `observedAt` is when the page loaded, as GitHub keeps the README it rendered.
 */
export function seedFromRepoPage(
  doc: Document,
  repoUrl: string,
  pageUrl: string,
  observedAt: number,
):
  | {
      source: "github";
      observedAt: number;
      post: { html: string; url: string };
    }
  | undefined {
  const nwo = doc.querySelector(NWO_META)?.getAttribute("content")?.trim();
  if (
    !nwo ||
    `https://github.com/${nwo}`.toLowerCase() !== repoUrl.toLowerCase()
  ) {
    return undefined;
  }
  const head = Array.from(
    doc.querySelectorAll(HEAD_META),
    (meta) => meta.outerHTML,
  );
  const body = [
    countsScript(doc),
    aboutSection(doc)?.outerHTML ?? "",
    doc.querySelector("article.markdown-body")?.outerHTML ?? "",
  ];
  const html = `<html><head>${head.join("")}</head><body>${body.join("")}</body></html>`;
  return { source: "github", observedAt, post: { html, url: pageUrl } };
}
