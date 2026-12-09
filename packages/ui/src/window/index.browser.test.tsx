import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";
import { Window } from ".";
import { cssVars } from "../css-vars";

function Panes() {
  const [width, setWidth] = useState(240);
  return (
    <Window.Root
      leftOpen
      style={{
        ...cssVars({ "--window-left-track": `${width}px` }),
        height: 240,
      }}
    >
      <Window.Panes>
        <Window.Left
          aria-label="Sidebar"
          minWidth={200}
          maxWidth={320}
          width={width}
          onResize={setWidth}
        >
          Sidebar
        </Window.Left>
        <Window.Center>Content</Window.Center>
      </Window.Panes>
    </Window.Root>
  );
}

async function setup() {
  const screen = await render(<Panes />);
  const separator = screen.getByRole("separator", { name: "Resize Sidebar" });
  return { screen, separator };
}

describe("Window resize handle", () => {
  it("takes focus with Tab as a vertical separator", async () => {
    const { separator } = await setup();

    await userEvent.tab();
    await expect.element(separator).toHaveFocus();
    await expect
      .element(separator)
      .toHaveAttribute("aria-orientation", "vertical");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "240");
  });

  it("steps the width with ArrowLeft and ArrowRight", async () => {
    const { separator } = await setup();

    await userEvent.tab();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "250");
    await userEvent.keyboard("{ArrowLeft}");
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "230");
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "270");
  });

  it("jumps to the minimum with Home and the maximum with End", async () => {
    const { separator } = await setup();

    await userEvent.tab();
    await userEvent.keyboard("{Home}");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "200");
    await userEvent.keyboard("{End}");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "320");
  });

  it("changes the width with a pointer drag", async () => {
    const { screen, separator } = await setup();

    await userEvent.dragAndDrop(separator, screen.getByText("Content"), {
      targetPosition: { x: 60, y: 20 },
    });
    await expect
      .poll(() => Number(separator.element().getAttribute("aria-valuenow")))
      .toBeGreaterThan(240);
  });
});

/** A pane the page lays out itself, beside the Window's columns, sized by its own track. */
function DockedPane() {
  const [width, setWidth] = useState(300);
  return (
    <Window.Root style={{ height: 240 }}>
      <Window.Panes>
        <Window.Center>
          <div style={{ display: "flex", height: 200 }}>
            <div style={{ flex: 1 }}>Library</div>
            <aside
              id="docked"
              aria-label="Docked"
              data-testid="docked"
              style={{
                ...cssVars({ "--docked-track": `${width}px` }),
                position: "relative",
                flex: "none",
                width: "var(--docked-track)",
              }}
            >
              <Window.Handle
                edge="right"
                controls="docked"
                track="--docked-track"
                minWidth={240}
                maxWidth={360}
                width={width}
                resizeLabel="Resize Docked"
                onResize={setWidth}
              />
              Docked
            </aside>
          </div>
        </Window.Center>
      </Window.Panes>
    </Window.Root>
  );
}

describe("Window.Handle on a pane of its own", () => {
  it("resizes the pane it controls from the keyboard", async () => {
    const screen = await render(<DockedPane />);
    const separator = screen.getByRole("separator", { name: "Resize Docked" });

    await userEvent.tab();
    await expect.element(separator).toHaveFocus();
    await expect.element(separator).toHaveAttribute("aria-controls", "docked");
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "310");
    await userEvent.keyboard("{End}");
    await expect.element(separator).toHaveAttribute("aria-valuenow", "360");
    await expect
      .poll(
        () =>
          screen.getByTestId("docked").element().getBoundingClientRect().width,
      )
      .toBe(360);
  });

  it("writes its track on the pane, never the Window's columns", async () => {
    const screen = await render(<DockedPane />);
    const separator = screen.getByRole("separator", { name: "Resize Docked" });

    await userEvent.dragAndDrop(separator, screen.getByText("Library"), {
      targetPosition: { x: 10, y: 20 },
    });
    await expect
      .poll(() => Number(separator.element().getAttribute("aria-valuenow")))
      .toBeGreaterThan(300);
    const root = document.querySelector<HTMLElement>('[data-slot="window"]');
    expect(root?.style.getPropertyValue("--window-right-track")).toBe("");
    expect(
      screen.getByTestId("docked").element().getBoundingClientRect().width,
    ).toBeGreaterThan(300);
  });
});
