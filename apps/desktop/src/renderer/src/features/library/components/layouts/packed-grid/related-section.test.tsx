import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { packList } from "@/features/library/components/layouts/packing";
import { LibraryGridProvider } from "@/features/saves";
import { resultNavigation } from "@/features/saves/navigation";
import { SavePackedGrid } from ".";

const HEADING = 40;
const ROW = 64;
const callbacks = {
  onClick: () => {},
  onPick: () => {},
  onAuxClick: () => {},
  onDoubleClick: () => {},
};
const pack = (ids: Array<string>) => packList(ids, 400, ROW, 48);

/** The test DOM has no layout, so every heading reports the same height. */
const offsetHeight = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "offsetHeight",
);

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    value: HEADING,
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  if (offsetHeight) {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
  }
});

async function render(
  matches: Array<string>,
  related: Array<string>,
  pinned: Array<string> = [],
) {
  const setLayout = vi.spyOn(resultNavigation, "setLayout");
  const main = pack(matches);
  await act(async () =>
    root.render(
      <LibraryGridProvider callbacks={callbacks} multiSelectActive={false}>
        <SavePackedGrid
          layout="list"
          items={main.items}
          totalHeight={main.totalHeight}
          lead={pinned.length ? pack(pinned) : undefined}
          divider={pinned.length ? <h2>Contents</h2> : undefined}
          related={related.length ? pack(related) : undefined}
        />
      </LibraryGridProvider>,
    ),
  );
  return setLayout.mock.lastCall?.[0].map(({ id, top }) => [id, top]);
}

const headings = () =>
  [...host.querySelectorAll("h2")].map((heading) => [
    heading.textContent,
    heading.parentElement?.style.top,
  ]);

it("puts the Related heading between the word matches and the rest", async () => {
  expect(await render(["a", "b"], ["r"])).toEqual([
    ["a", 0],
    ["b", ROW],
    ["r", ROW * 2 + HEADING],
  ]);
  expect(headings()).toEqual([["Related", `${ROW * 2}px`]]);
});

it("starts with the heading when no word matches", async () => {
  expect(await render([], ["r"])).toEqual([["r", HEADING]]);
  expect(headings()).toEqual([["Related", "0px"]]);
});

it("follows pinned Saves and the folder's contents", async () => {
  expect(await render(["a"], ["r"], ["p"])).toEqual([
    ["p", 0],
    ["a", ROW + HEADING],
    ["r", ROW * 2 + HEADING * 2],
  ]);
  expect(headings()).toEqual([
    ["Contents", `${ROW}px`],
    ["Related", `${ROW * 2 + HEADING}px`],
  ]);
});

it("has no heading without related Saves", async () => {
  await render(["a"], []);
  expect(headings()).toEqual([]);
});
