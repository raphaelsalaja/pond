import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ExcerptSnapshot } from ".";

const ID = "01JD0000000000000000000000";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("shows an outside image the Note linked to by its alt text", () => {
  act(() =>
    root.render(
      <ExcerptSnapshot
        excerpt={{
          id: ID,
          body: "Progress so far.\n\n![chart](https://example.com/100%_done.png)",
        }}
      />,
    ),
  );
  expect(host.textContent).toContain("Progress so far.");
  expect(host.textContent).toContain("chart");
  expect(host.querySelector("img")).toBeNull();
});

it("loads an image kept in the Excerpt's own folder", () => {
  act(() =>
    root.render(
      <ExcerptSnapshot
        excerpt={{ id: ID, body: `![chart](${ID}.files/01-chart.png)` }}
      />,
    ),
  );
  expect(host.querySelector("img")?.getAttribute("src")).toBe(
    `pond://_excerpts/${ID}.files/01-chart.png`,
  );
});
