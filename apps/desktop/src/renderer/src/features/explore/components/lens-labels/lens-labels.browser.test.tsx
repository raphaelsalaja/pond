import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ExploreScene } from "@/features/explore/lib/scene";
import { LensLabels } from "./";

let host: HTMLDivElement | null = null;

afterEach(() => {
  host?.remove();
  host = null;
});

function mount(camera: ExploreScene["camera"]) {
  host = document.createElement("div");
  host.style.cssText = "position: relative; width: 800px; height: 600px";
  document.body.append(host);
  const root = createRoot(host);
  const scene = { camera };
  const blocks = [
    { label: "March 2026", count: 12, col: 0, row: 1, cols: 4, rows: 3 },
    { label: "Tiny", count: 1, col: 10, row: 1, cols: 2, rows: 1 },
  ];
  act(() => root.render(<LensLabels blocks={blocks} scene={() => scene} />));
  return {
    root,
    headings: () => [
      ...(host?.querySelectorAll<HTMLElement>("[aria-hidden] > div") ?? []),
    ],
  };
}

it("puts each group's heading over the top-left of its block and follows the camera", async () => {
  const { root, headings } = mount({ x: 0, y: 0, zoom: 0.5 });
  await vi.waitFor(() => expect(headings()[0]?.style.transform).not.toBe(""));
  /** Block (0, 1) starts at world (-100, 140); at zoom 0.5 around the middle of an 800 × 600 view that's (350, 370). */
  expect(headings()[0]?.style.transform).toBe(
    "translate(350px, 370px) translateY(-100%)",
  );
  expect(headings()[0]?.textContent).toBe("March 202612");
  act(() => root.unmount());
});

it("hides a heading whose block is too narrow on screen to hold it", async () => {
  const { root, headings } = mount({ x: 0, y: 0, zoom: 0.1 });
  await vi.waitFor(() => expect(headings()[0]?.style.transform).not.toBe(""));
  expect(headings()[0]?.hidden).toBe(false);
  expect(headings()[1]?.hidden).toBe(true);
  act(() => root.unmount());
});
