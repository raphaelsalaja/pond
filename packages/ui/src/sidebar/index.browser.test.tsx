import { IconInbox } from "@pond/icons";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Sidebar } from ".";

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
