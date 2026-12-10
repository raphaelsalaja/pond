/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { isXHost, xPostAt, xPostUrl } from "./post-target";

const BASE = "https://x.com/home";

function page(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

function pick(root: HTMLElement, selector: string): Element {
  const node = root.querySelector(selector);
  if (!node) throw new Error(`No ${selector}`);
  return node;
}

/** X's timeline from December 2026: the card is a `role=link` div and photos sit under a button. */
const CARD = `
  <div role="link" data-href="/alice/status/111">
    <article>
      <a href="/alice">Alice</a>
      <p id="text">Hello</p>
      <div><img id="photo" style="pointer-events:none" src="https://pbs.twimg.com/media/a.jpg"><button id="cover"></button></div>
      <div role="link" data-href="/bob/status/222">
        <article><p id="quote">Quoted</p></article>
      </div>
      <a id="analytics" href="/alice/status/111/analytics">Views</a>
    </article>
  </div>
  <aside id="sidebar">Terms</aside>
`;

describe("xPostAt", () => {
  it("finds the post a right-click on its text lands on", () => {
    const root = page(CARD);
    expect(xPostAt(pick(root, "#text"), BASE)).toBe(
      "https://x.com/alice/status/111",
    );
  });

  it("finds the post under the button that covers its photo", () => {
    const root = page(CARD);
    expect(xPostAt(pick(root, "#cover"), BASE)).toBe(
      "https://x.com/alice/status/111",
    );
  });

  it("finds the quoted post rather than the one quoting it", () => {
    const root = page(CARD);
    expect(xPostAt(pick(root, "#quote"), BASE)).toBe(
      "https://x.com/bob/status/222",
    );
  });

  it("reads the post from a link to one of its own pages", () => {
    const root = page(CARD);
    expect(xPostAt(pick(root, "#analytics"), BASE)).toBe(
      "https://x.com/alice/status/111",
    );
  });

  it("reads a photo link from X's older markup", () => {
    const root = page(
      `<a href="/carol/status/333/photo/1"><div><img id="old"></div></a>`,
    );
    expect(xPostAt(pick(root, "#old"), BASE)).toBe(
      "https://x.com/carol/status/333",
    );
  });

  it("finds nothing outside a post", () => {
    const root = page(CARD);
    expect(xPostAt(pick(root, "#sidebar"), BASE)).toBeNull();
  });

  it("finds nothing on another site", () => {
    const root = page(CARD);
    expect(xPostAt(pick(root, "#text"), "https://example.com/")).toBeNull();
  });
});

describe("xPostUrl", () => {
  it.each([
    ["https://twitter.com/alice/status/111", "https://x.com/alice/status/111"],
    ["https://mobile.x.com/alice/status/111", "https://x.com/alice/status/111"],
    ["https://x.com/i/web/status/111", "https://x.com/i/web/status/111"],
  ])("reads %s", (href, url) => {
    expect(xPostUrl(href)).toBe(url);
  });

  it.each([
    "https://x.com/home",
    "https://x.com/alice/statuses",
    "https://example.com/alice/status/111",
    "not a url",
    undefined,
  ])("ignores %s", (href) => {
    expect(xPostUrl(href)).toBeNull();
  });
});

describe("isXHost", () => {
  it.each(["x.com", "twitter.com", "www.x.com", "mobile.twitter.com"])(
    "knows %s",
    (host) => {
      expect(isXHost(host)).toBe(true);
    },
  );

  it("ignores lookalikes", () => {
    expect(isXHost("x.com.example.org")).toBe(false);
  });
});
