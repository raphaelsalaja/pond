import { ReactFlowProvider } from "@xyflow/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { hiddenByFill } from "@/shared/test/hidden-by-fill";
import { Minimap } from "../minimap";
import { PlaceLayer } from "../place-layer";
import styles from "./styles.module.css";
import "@xyflow/react/dist/base.css";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width: 800px; height: 600px; display: flex;";
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function find(selector: string): Element {
  const element = host.querySelector(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
}

it("keeps the canvas visible under every accent fill in every theme", () => {
  act(() => {
    root.render(
      <ReactFlowProvider>
        <div className={styles.board}>
          <div className="react-flow__selection" />
          <PlaceLayer onPlace={() => {}} />
          <Minimap
            shown
            items={[
              {
                id: "section",
                kind: "section",
                selected: true,
                x: 0,
                y: 0,
                width: 400,
                height: 300,
              },
            ]}
          />
        </div>
      </ReactFlowProvider>,
    );
  });
  const layer = find(`.${styles.board} > :nth-child(2)`);
  /** Capture needs a live pointer, which a dispatched event has not. */
  Object.defineProperties(layer, {
    setPointerCapture: { value: () => {} },
    hasPointerCapture: { value: () => true },
  });
  const bounds = layer.getBoundingClientRect();
  const pointer = (type: string, x: number, y: number) =>
    act(() => {
      layer.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          clientX: bounds.left + x,
          clientY: bounds.top + y,
        }),
      );
    });
  pointer("pointerdown", 20, 20);
  pointer("pointermove", 220, 160);

  const preview = layer.firstElementChild;
  if (!preview) throw new Error("no preview while dragging");
  const selection = find(".react-flow__selection");
  const viewport = find("svg > rect:last-child");
  const section = find("rect[data-selected]");
  expect(
    hiddenByFill({
      selection: () => getComputedStyle(selection).backgroundColor,
      placing: () => getComputedStyle(preview).backgroundColor,
      viewport: () => getComputedStyle(viewport).fill,
      section: () => getComputedStyle(section).fill,
    }),
  ).toEqual([]);
});
