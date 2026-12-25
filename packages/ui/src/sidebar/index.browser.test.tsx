import { IconInbox } from "@pond/icons";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Sidebar } from ".";
import { cssVars } from "../css-vars";

function textLeft(element: HTMLElement): number {
  const text = [...element.childNodes].find(
    (node) => node.nodeType === Node.TEXT_NODE,
  );
  if (!text) throw new Error("Missing direct text");
  const range = document.createRange();
  range.selectNodeContents(text);
  return range.getBoundingClientRect().left;
}

it("insets result rows without moving their text", async () => {
  const screen = await render(
    <Sidebar.Root>
      <Sidebar.Group>
        <Sidebar.Item>
          <Sidebar.Icon>
            <IconInbox />
          </Sidebar.Icon>
          <Sidebar.ItemLabel>Processing</Sidebar.ItemLabel>
        </Sidebar.Item>
        <Sidebar.ResultButton>Visual Similarity</Sidebar.ResultButton>
      </Sidebar.Group>
    </Sidebar.Root>,
  );

  const section = screen.getByRole("button", { name: "Processing" }).element();
  const result = screen
    .getByRole("button", { name: "Visual Similarity" })
    .element();
  const label = screen.getByText("Processing").element();
  const sectionBox = section.getBoundingClientRect();
  const resultBox = result.getBoundingClientRect();

  expect(resultBox.left - sectionBox.left).toBeCloseTo(24, 1);
  expect(textLeft(result) - label.getBoundingClientRect().left).toBeCloseTo(
    2,
    1,
  );
});

it("scales row height with text size without moving the row's width", async () => {
  const style = cssVars({ "--ds-text-row-scale": "1.25" });
  const screen = await render(
    <div style={style}>
      <Sidebar.Root>
        <Sidebar.Item>
          <Sidebar.Icon>
            <IconInbox />
          </Sidebar.Icon>
          <Sidebar.ItemLabel>Processing</Sidebar.ItemLabel>
        </Sidebar.Item>
      </Sidebar.Root>
    </div>,
  );

  const row = screen.getByRole("button", { name: "Processing" }).element();
  const box = row.getBoundingClientRect();
  expect(box.height).toBeCloseTo(35, 1);
  expect(box.width).toBeCloseTo(220, 1);
});

it("grows sidebar icon slots instead of clipping their glyphs", async () => {
  const screen = await render(
    <div
      style={cssVars({
        "--ds-icon-scale": "1.25",
        "--ds-text-row-scale": "1.25",
      })}
    >
      <Sidebar.Root>
        <Sidebar.Item>
          <Sidebar.Icon>
            <IconInbox size={14} />
          </Sidebar.Icon>
          <Sidebar.ItemLabel>Processing</Sidebar.ItemLabel>
        </Sidebar.Item>
      </Sidebar.Root>
    </div>,
  );

  const label = screen.getByText("Processing").element();
  const svg = label.parentElement?.querySelector("svg");
  const slot = svg?.parentElement;
  if (!svg || !slot) throw new Error("Missing sidebar icon");
  const svgBox = svg.getBoundingClientRect();
  const slotBox = slot.getBoundingClientRect();

  expect(slotBox.width).toBeCloseTo(17.5, 1);
  expect(slotBox.height).toBeCloseTo(17.5, 1);
  expect(svgBox.width).toBeCloseTo(17.5, 1);
  expect(label.getBoundingClientRect().left - slotBox.right).toBeCloseTo(
    7.5,
    1,
  );
});

it("scales icons together with their layout size", async () => {
  const screen = await render(
    <>
      <div data-testid="base-icon" style={{ display: "inline-flex" }}>
        <IconInbox size={14} />
      </div>
      <div
        data-testid="scaled-icon"
        style={{
          display: "inline-flex",
          ...cssVars({ "--ds-icon-scale": "1.2" }),
        }}
      >
        <IconInbox size={14} />
      </div>
    </>,
  );

  const artwork = (testId: string) => {
    const host = screen.getByTestId(testId).element();
    const svg = host.querySelector("svg");
    if (!svg) throw new Error("Missing icon artwork");
    return { host, svg };
  };
  const base = artwork("base-icon");
  const scaled = artwork("scaled-icon");
  const baseBox = base.svg.getBoundingClientRect();
  const scaledBox = scaled.svg.getBoundingClientRect();

  expect(scaled.host.getBoundingClientRect().width).toBeCloseTo(16.8, 1);
  expect(baseBox.width).toBeCloseTo(14, 1);
  expect(scaledBox.width / baseBox.width).toBeCloseTo(1.2, 2);
});
