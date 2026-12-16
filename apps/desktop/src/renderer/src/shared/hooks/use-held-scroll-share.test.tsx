import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useHeldScrollShare } from "./use-held-scroll-share";

const VIEWPORT = 500;

let scroller: HTMLDivElement;
let scrollHeight: number;
let root: Root;
const getScrollElement = () => scroller;

function Harness(props: { loadedEnd: number; height: number }) {
  useHeldScrollShare({ getScrollElement, ...props });
  return null;
}

/** Resizes the list the way a commit does: the browser clamps `scrollTop` before any effect runs. */
async function show(loadedEnd: number, height: number) {
  scrollHeight = height;
  scroller.scrollTop = Math.min(scroller.scrollTop, height - VIEWPORT);
  await act(async () =>
    root.render(<Harness loadedEnd={loadedEnd} height={height} />),
  );
}

function scrollTo(top: number) {
  scroller.scrollTop = top;
  scroller.dispatchEvent(new Event("scroll"));
}

beforeEach(() => {
  scroller = document.createElement("div");
  Object.defineProperty(scroller, "clientHeight", { value: VIEWPORT });
  Object.defineProperty(scroller, "scrollHeight", { get: () => scrollHeight });
  Object.defineProperty(scroller, "scrollTo", {
    value: ({ top = 0 }: ScrollToOptions) => {
      scroller.scrollTop = top;
    },
  });
  const host = document.createElement("div");
  scroller.append(host);
  document.body.append(scroller);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  scroller.remove();
});

it("stays at the end while pages change the list's height", async () => {
  await show(1000, 10_500);
  scrollTo(10_000);
  await show(2000, 12_500);
  expect(scroller.scrollTop).toBe(12_000);
  await show(3000, 9500);
  expect(scroller.scrollTop).toBe(9000);
});

it("keeps its share of a list that gets shorter", async () => {
  await show(1000, 10_500);
  scrollTo(7500);
  await show(2000, 6500);
  expect(scroller.scrollTop).toBe(4500);
});

it("leaves loaded items where they are", async () => {
  await show(1000, 10_500);
  scrollTo(900);
  await show(2000, 12_500);
  expect(scroller.scrollTop).toBe(900);
});
