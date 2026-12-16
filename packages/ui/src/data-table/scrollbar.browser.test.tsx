import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";
import { DataTable } from ".";
import { isHTMLElement } from "../dom";

const rows = Array.from({ length: 1000 }, (_, index) => ({
  id: `row-${index}`,
}));

let selected: ReadonlyArray<string> = [];

async function renderTable(scrollbar: boolean) {
  const screen = await render(
    <div style={{ width: 480 }}>
      <DataTable.Provider
        data={rows}
        columns={[{ id: "name", header: "Name", cell: (row) => row.id }]}
        getRowId={(row) => row.id}
        height={400}
        selectOnClick
        onSelectionChange={(ids) => {
          selected = ids;
        }}
        rowHeight={40}
      >
        <DataTable.Hotkeys />
        <DataTable.Root aria-label="Downloads" scrollbar={scrollbar} />
      </DataTable.Provider>
    </div>,
  );
  const viewport = screen.container.querySelector<HTMLElement>(
    '[data-scroll-fade="vertical"]',
  );
  if (!viewport) throw new Error("Missing table viewport");
  return { screen, viewport };
}

it("reserves room for a scrollbar only in a table that asks for one", async () => {
  const plain = await renderTable(false);
  expect(plain.viewport.offsetWidth - plain.viewport.clientWidth).toBe(0);
  await plain.screen.unmount();

  const { viewport } = await renderTable(true);
  expect(viewport.offsetWidth - viewport.clientWidth).toBe(12);
});

it("drags to the end of the list without moving the selection or the cursor", async () => {
  const { screen, viewport } = await renderTable(true);
  await screen.getByText("row-2", { exact: true }).click();
  const x = viewport.offsetWidth - 6;
  const height = viewport.offsetHeight;

  await userEvent.dragAndDrop(viewport, viewport, {
    sourcePosition: { x, y: 50 },
    targetPosition: { x, y: height - 4 },
    steps: 8,
  });

  await expect
    .poll(() =>
      Math.round(
        viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop,
      ),
    )
    .toBe(0);
  await expect.element(screen.getByText("row-999")).toBeVisible();
  expect(selected).toEqual(["row-2"]);
});

it("stays where it is when a press on the scrollbar would focus the table", async () => {
  const { screen, viewport } = await renderTable(true);
  await screen.getByText("row-2", { exact: true }).click();
  const focused = document.activeElement;
  if (isHTMLElement(focused)) focused.blur();
  viewport.scrollTo({ top: 20_000, behavior: "instant" });
  await expect.element(screen.getByText("row-500")).toBeVisible();

  await userEvent.click(viewport, {
    position: {
      x: viewport.offsetWidth - 6,
      y: 36 + (viewport.offsetHeight - 36) / 2,
    },
  });
  await expect
    .element(screen.getByRole("grid", { name: "Downloads" }))
    .not.toHaveFocus();
  expect(viewport.scrollTop).toBe(20_000);
});
