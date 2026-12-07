// @vitest-environment node

import { CaptureSeedSchema } from "@pond/schema/capture";
import { beforeAll, describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { githubSeedFromPage, loadGithubSeedReader } from "./github-seed";
import { seedFromRelay } from "./relay-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_URL = "https://github.com/vercel/next.js";
const PREVIEW =
  "https://repository-images.githubusercontent.com/70107786/4602445c";

/**
 * The parts of a repository page the extension sends: its repository meta,
 * the About section and the README, as GitHub renders them.
 */
function repoHtml(
  opts: { nwo?: string; image?: string | null; isPublic?: boolean } = {},
): string {
  const image =
    opts.image === null
      ? ""
      : `<meta property="og:image" content="${opts.image ?? PREVIEW}">`;
  return `<html><head>
<meta name="octolytics-dimension-repository_nwo" content="${opts.nwo ?? "vercel/next.js"}">
<meta name="octolytics-dimension-repository_public" content="${opts.isPublic === false ? "false" : "true"}">
${image}
</head><body>
<script type="application/json">{"stargazerCount":131000,"forksCount":28000}</script>
<div class="sidebarSection"><h2><span>About</span></h2>
<p class="description">The React Framework</p>
<div><a href="https://nextjs.org">nextjs.org</a></div>
<a href="/topics/react">react</a>
</div>
<article class="markdown-body"><h1>Next.js</h1><p>Get started with <a href="/vercel/next.js/blob/canary/docs.md">the docs</a>.</p></article>
</body></html>`;
}

function page(opts: Parameters<typeof repoHtml>[0] = {}) {
  return { html: repoHtml(opts), url: PAGE_URL };
}

beforeAll(async () => {
  await loadGithubSeedReader();
});

describe("githubSeedFromPage", () => {
  it("reads the repository, its About line, README and preview", () => {
    const seed = githubSeedFromPage(page(), "vercel/next.js");
    const capture = seed?.rawJson.capture;

    expect(capture?.id).toBe("vercel/next.js");
    expect(capture?.url).toBe("https://github.com/vercel/next.js");
    expect(capture?.title).toBe("vercel/next.js");
    expect(capture?.description).toContain("The React Framework");
    expect(capture?.description).toContain("Topics: react");
    expect(capture?.extras?.externalLink).toBe("https://nextjs.org/");
    expect(capture?.article?.html).toContain(
      'href="https://github.com/vercel/next.js/blob/canary/docs.md"',
    );
    expect(capture?.media).toEqual([{ url: PREVIEW, type: "image" }]);
    expect(seed?.title).toBe("vercel/next.js");
    expect(seed?.author).toBe("vercel");
    expect(seed?.mediaUrl).toBe(PREVIEW);
    expect(seed?.mediaType).toBe("image");
  });

  it("matches the repository whatever its case in the address", () => {
    const seed = githubSeedFromPage(page(), "Vercel/Next.js");

    expect(seed?.rawJson.capture?.id).toBe("vercel/next.js");
  });

  it("draws GitHub's card for a public page without a preview, as harvest does", () => {
    const seed = githubSeedFromPage(page({ image: null }), "vercel/next.js");

    expect(seed?.rawJson.capture?.media[0]?.url).toMatch(
      /^https:\/\/opengraph\.githubassets\.com\/[0-9a-f]{64}\/vercel\/next\.js$/,
    );
  });

  it("keeps a private repository without media, as harvest does", () => {
    const seed = githubSeedFromPage(
      page({ image: null, isPublic: false }),
      "vercel/next.js",
    );

    expect(seed?.rawJson.capture?.media).toEqual([]);
    expect(seed?.mediaUrl).toBeNull();
    expect(seed?.mediaType).toBeNull();
  });

  it("reads nothing for another repository's page", () => {
    expect(
      githubSeedFromPage(page({ nwo: "vercel/swr" }), "vercel/next.js"),
    ).toBeNull();
  });

  it("reads nothing from a malformed page or one off GitHub", () => {
    expect(githubSeedFromPage("<html></html>", "vercel/next.js")).toBeNull();
    expect(
      githubSeedFromPage({ html: 7, url: PAGE_URL }, "vercel/next.js"),
    ).toBeNull();
    expect(
      githubSeedFromPage(
        { html: "<html><body>Sign in</body></html>", url: PAGE_URL },
        "vercel/next.js",
      ),
    ).toBeNull();
    expect(
      githubSeedFromPage(
        { html: repoHtml(), url: "https://example.com/vercel/next.js" },
        "vercel/next.js",
      ),
    ).toBeNull();
  });
});

describe("seedFromRelay for GitHub", () => {
  it("seeds a starred repository with the page it was starred on", () => {
    const relay = CaptureSeedSchema.parse({
      source: "github",
      observedAt: NOW - 60_000,
      post: page(),
    });
    const seed = seedFromRelay(PAGE_URL, relay, NOW);

    expect(seed?.rawJson.extractorId).toBe("github-relay-seed");
    expect(seed?.rawJson.extractedAt).toBe(
      new Date(NOW - 60_000).toISOString(),
    );
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("drops a Seed for another repository, another Source, or one past freshness", () => {
    expect(
      seedFromRelay(
        PAGE_URL,
        {
          source: "github",
          observedAt: NOW,
          post: page({ nwo: "vercel/swr" }),
        },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        PAGE_URL,
        { source: "youtube", observedAt: NOW, post: page() },
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(
        PAGE_URL,
        { source: "github", observedAt: NOW - 2 * DAY_MS, post: page() },
        NOW,
      ),
    ).toBeNull();
  });
});
