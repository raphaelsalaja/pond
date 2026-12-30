import { runInContext } from "node:vm";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { buildBookmarksExpression } from "./list";

it("stores a WebP photo's original in a format X serves", async () => {
  const dom = new JSDOM(
    `<!doctype html><body><main><article data-testid="tweet">
      <a href="/mo/status/42"></a>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Photo1?format=webp&name=small"></div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Photo2?format=png&name=small"></div>
    </article></main></body>`,
    { url: "https://x.com/i/bookmarks", runScripts: "outside-only" },
  );
  /** jsdom lays nothing out, so it has no scrolling element. */
  Object.defineProperty(dom.window.document, "scrollingElement", {
    value: dom.window.document.documentElement,
  });
  /** The walk's waits end at once. */
  Object.assign(dom.window, {
    scrollBy: () => undefined,
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
  });

  const result: unknown = await runInContext(
    buildBookmarksExpression({ knownIds: [] }),
    dom.getInternalVMContext(),
  );

  expect(result).toMatchObject({
    ok: true,
    entries: [
      {
        tweetId: "42",
        mediaUrls: [
          {
            url: "https://pbs.twimg.com/media/Photo1?format=jpg&name=orig",
            type: "image",
          },
          {
            url: "https://pbs.twimg.com/media/Photo2?format=png&name=orig",
            type: "image",
          },
        ],
      },
    ],
  });
});
