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
    <Window.Root
      style={{
        height: 240,
        ...cssVars({ "--window-chrome-zoom-compensation": 2 }),
      }}
    >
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
    expect(separator.element().getBoundingClientRect().width).toBeCloseTo(8);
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

function CompensatedShell({
  compensation,
  rail = true,
}: {
  compensation: number;
  rail?: boolean;
}) {
  const [sidebarWidth, setSidebarWidth] = useState(240);
  return (
    <Window.Root
      leftOpen
      surface="island"
      style={{
        width: 720,
        height: 360,
        ...cssVars({
          "--window-chrome-zoom-compensation": compensation,
          "--window-chrome-start": "100px",
          "--window-left-track": `${sidebarWidth}px`,
        }),
      }}
    >
      <Window.Toolbar>
        <Window.Leading>
          <button type="button" data-testid="leading-control">
            Leading
          </button>
        </Window.Leading>
        <Window.Bar>Title</Window.Bar>
        <Window.Trailing>
          <button type="button">Trailing</button>
        </Window.Trailing>
      </Window.Toolbar>
      {rail ? (
        <Window.Rail>
          <div style={{ width: 32, height: 32 }} />
        </Window.Rail>
      ) : null}
      <Window.Panes>
        <Window.Left
          aria-label="Sidebar"
          minWidth={200}
          maxWidth={320}
          width={sidebarWidth}
          onResize={setSidebarWidth}
        >
          Sidebar
        </Window.Left>
        <Window.Center>Content</Window.Center>
      </Window.Panes>
      <div
        data-testid="drag-surface"
        style={{ position: "fixed", inset: 0, pointerEvents: "none" }}
      />
    </Window.Root>
  );
}

function part<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

describe("Window chrome zoom compensation", () => {
  it.each([0.5, 1, 2])(
    "scales fixed shell geometry by %s while logical widths stay constant",
    async (compensation) => {
      await render(<CompensatedShell compensation={compensation} />);

      const root = part<HTMLElement>('[data-slot="window"]');
      const toolbar = part<HTMLElement>('[data-slot="toolbar"]');
      const rail = part<HTMLElement>('[data-slot="rail"]');
      const panes = part<HTMLElement>('[data-slot="panes"]');
      const sidebar = part<HTMLElement>('[data-slot="left"]');
      const sidebarGrid = sidebar.firstElementChild;
      const control = part<HTMLElement>('[data-testid="leading-control"]');
      if (!sidebarGrid) throw new Error("Missing sidebar grid");

      expect(toolbar.getBoundingClientRect().height).toBeCloseTo(
        44 * compensation,
      );
      expect(rail.getBoundingClientRect().width).toBeCloseTo(32 * compensation);
      expect(root.style.getPropertyValue("--window-rail-width")).toBe("32px");
      expect(sidebarGrid.getBoundingClientRect().width).toBeCloseTo(
        240 * compensation,
      );
      expect(
        Number.parseFloat(getComputedStyle(root).paddingBottom),
      ).toBeCloseTo(8 * compensation);
      expect(
        Number.parseFloat(getComputedStyle(panes).borderTopLeftRadius),
      ).toBeCloseTo(12 * compensation);
      expect(
        control.getBoundingClientRect().left -
          root.getBoundingClientRect().left,
      ).toBeCloseTo(100 * compensation);
    },
  );

  it.each([0.5, 2])(
    "keeps traffic-light clearance at %s without the rail",
    async (compensation) => {
      await render(
        <CompensatedShell compensation={compensation} rail={false} />,
      );

      const root = part<HTMLElement>('[data-slot="window"]');
      const control = part<HTMLElement>('[data-testid="leading-control"]');
      expect(
        control.getBoundingClientRect().left -
          root.getBoundingClientRect().left,
      ).toBeCloseTo(100 * compensation);
    },
  );

  it.each([
    { compensation: 2, handleWidth: 16, dragDistance: 100 },
    { compensation: 0.5, handleWidth: 4, dragDistance: 25 },
  ])(
    "drags shell columns in logical widths at compensation $compensation",
    async ({ compensation, handleWidth, dragDistance }) => {
      const screen = await render(
        <CompensatedShell compensation={compensation} />,
      );
      const separator = screen.getByRole("separator", {
        name: "Resize Sidebar",
      });
      const box = separator.element().getBoundingClientRect();
      expect(box.width).toBeCloseTo(handleWidth);
      const start = {
        x: Math.round(box.left + box.width / 2),
        y: Math.round(box.top + box.height / 2),
      };

      await userEvent.dragAndDrop(
        separator,
        screen.getByTestId("drag-surface"),
        {
          force: true,
          targetPosition: { x: start.x + dragDistance, y: start.y },
        },
      );

      await expect.element(separator).toHaveAttribute("aria-valuenow", "290");
    },
  );
});
