/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { seedFromRepoPage } from "./posts";

const REPO = "https://github.com/vercel/next.js";
const PREVIEW =
  "https://repository-images.githubusercontent.com/70107786/4602445c";

/** A repository page as GitHub renders it, with the parts a Seed leaves behind. */
function repoPage(
  opts: { nwo?: string | null; image?: boolean } = {},
): Document {
  const nwo =
    opts.nwo === null
      ? ""
      : `<meta name="octolytics-dimension-repository_nwo" content="${opts.nwo ?? "vercel/next.js"}">`;
  const image =
    opts.image === false
      ? ""
      : `<meta property="og:image" content="${PREVIEW}">`;
  return new DOMParser().parseFromString(
    `<!doctype html><html><head>
<title>GitHub - vercel/next.js</title>
<meta name="octolytics-dimension-repository_public" content="true">
${nwo}
${image}
<link rel="stylesheet" href="/assets/primer.css">
</head><body>
<header><nav>Sign in</nav></header>
<script type="application/json" data-target="react-app.embeddedData">{"payload":{"repo":{"stargazerCount":131000,"forksCount":28000}}}</script>
<div class="sidebar"><h2>About</h2><p>The React Framework</p></div>
<article class="markdown-body"><h1>Next.js</h1></article>
<footer>© GitHub</footer>
</body></html>`,
    "text/html",
  );
}

describe("seedFromRepoPage", () => {
  it("keeps the repository meta, counts, About section and README", () => {
    const seed = seedFromRepoPage(repoPage(), REPO, `${REPO}/tree/canary`, 500);
    const html = seed?.post.html ?? "";

    expect(seed?.source).toBe("github");
    expect(seed?.observedAt).toBe(500);
    expect(seed?.post.url).toBe(`${REPO}/tree/canary`);
    expect(html).toContain(
      '<meta name="octolytics-dimension-repository_nwo" content="vercel/next.js">',
    );
    expect(html).toContain(
      '<meta name="octolytics-dimension-repository_public" content="true">',
    );
    expect(html).toContain(`<meta property="og:image" content="${PREVIEW}">`);
    expect(html).toContain(
      '<script type="application/json">{"stargazerCount":131000,"forksCount":28000}</script>',
    );
    expect(html).toContain("<h2>About</h2><p>The React Framework</p>");
    expect(html).toContain(
      '<article class="markdown-body"><h1>Next.js</h1></article>',
    );
    expect(html).not.toContain("Sign in");
    expect(html).not.toContain("primer.css");
  });

  it("matches the repository whatever its case in the star's address", () => {
    expect(
      seedFromRepoPage(
        repoPage(),
        "https://github.com/Vercel/Next.js",
        REPO,
        500,
      ),
    ).toBeDefined();
  });

  it("keeps a page without a preview image", () => {
    const html =
      seedFromRepoPage(repoPage({ image: false }), REPO, REPO, 500)?.post
        .html ?? "";

    expect(html).not.toContain("og:image");
    expect(html).toContain("markdown-body");
  });

  it("has nothing for a star clicked on another repository's page", () => {
    expect(
      seedFromRepoPage(repoPage({ nwo: "vercel/swr" }), REPO, REPO, 500),
    ).toBeUndefined();
  });

  it("has nothing for a page that isn't a repository", () => {
    expect(
      seedFromRepoPage(repoPage({ nwo: null }), REPO, REPO, 500),
    ).toBeUndefined();
  });
});
