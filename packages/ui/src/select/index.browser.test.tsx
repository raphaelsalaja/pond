import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { Select } from ".";
import { expectAccessible } from "../../test/axe";

const SORT = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
  { value: "title", label: "Title" },
];

function SortSelect({ disabled }: { disabled?: boolean }) {
  return (
    <Select.Root items={SORT} defaultValue="newest" disabled={disabled}>
      <Select.Trigger aria-label="Sort Saves">
        <Select.Value />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner>
          <Select.Popup>
            <Select.Items items={SORT} />
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

const trigger = () => page.getByRole("combobox", { name: "Sort Saves" });

describe("Select keyboard", () => {
  it("opens with Enter, picks with arrows and Enter, and returns focus", async () => {
    await render(<SortSelect />);

    await userEvent.tab();
    await expect.element(trigger()).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("listbox")).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "Newest First" }))
      .toHaveAttribute("aria-selected", "true");
    await expectAccessible();

    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Enter}");

    await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();
    await expect.element(trigger()).toHaveFocus();
    await expect.element(trigger()).toHaveTextContent("Oldest First");
  });

  it("closes with Escape without changing the value", async () => {
    await render(<SortSelect />);

    await userEvent.tab();
    await userEvent.keyboard(" ");
    await expect.element(page.getByRole("listbox")).toBeVisible();

    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Escape}");

    await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();
    await expect.element(trigger()).toHaveFocus();
    await expect.element(trigger()).toHaveTextContent("Newest First");
  });

  it("skips a disabled select in the tab order", async () => {
    await render(
      <>
        <SortSelect disabled />
        <button type="button">After</button>
      </>,
    );

    await userEvent.tab();
    await expect
      .element(page.getByRole("button", { name: "After" }))
      .toHaveFocus();
  });
});

it("fits compact lists and omits hidden indicators", async () => {
  const sizes = [11, 12, 13, 14].map((size) => ({
    value: size,
    label: `${size} px`,
    hideIndicator: true,
  }));
  document.documentElement.style.setProperty("--ds-text-row-scale", "1.25");
  await render(
    <Select.Root items={sizes} defaultValue={13}>
      <Select.Trigger aria-label="Text Size">
        <Select.Value />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner align="end">
          <Select.Popup width="fit">
            <Select.Items items={sizes} />
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>,
  );

  const trigger = page.getByRole("combobox", { name: "Text Size" });
  await userEvent.click(trigger);
  await userEvent.keyboard("{ArrowDown}");
  const option = page.getByRole("option", { name: "13 px" });
  await expect.element(option).toBeVisible();
  const element = option.element();
  const style = getComputedStyle(element);
  const popup = document.querySelector('[data-width="fit"]');
  if (!popup) throw new Error("Missing fitted popup");

  expect(element.querySelector("svg")).toBeNull();
  expect(trigger.element().getBoundingClientRect().height).toBeCloseTo(37.5, 1);
  expect(Number.parseFloat(style.height)).toBeCloseTo(40, 1);
  expect(getComputedStyle(element, "::before").backgroundColor).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(Number.parseFloat(style.paddingRight)).toBeCloseTo(
    Number.parseFloat(style.paddingLeft),
    1,
  );
  expect(popup.getBoundingClientRect().width).toBeLessThan(100);
  document.documentElement.style.removeProperty("--ds-text-row-scale");
});
