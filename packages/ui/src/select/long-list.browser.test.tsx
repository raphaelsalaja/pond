import { afterEach, expect, it, onTestFinished } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { Select } from ".";
import { Dialog } from "../dialog";

const FOLDERS = Array.from({ length: 60 }, (_, index) => ({
  value: `folder-${index}`,
  label: `Parent › Child › Folder ${index + 1}`,
}));

afterEach(() => {
  document.documentElement.style.overflow = "";
  document.body.style.overflow = "";
  document.scrollingElement?.scrollTo({ top: 0, behavior: "instant" });
});

function FolderSelect({ defaultValue }: { defaultValue?: string }) {
  return (
    <div style={{ height: "100dvh", overflow: "hidden", paddingTop: 200 }}>
      <Select.Root items={FOLDERS} defaultValue={defaultValue}>
        <Select.Trigger aria-label="Folder">
          <Select.Value placeholder="Choose a Folder" />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner>
            <Select.Popup>
              <Select.List>
                {FOLDERS.map((folder) => (
                  <Select.Item key={folder.value} value={folder.value}>
                    <Select.ItemText>{folder.label}</Select.ItemText>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

async function open(props: Parameters<typeof FolderSelect>[0]) {
  // Like the app shell: the document never scrolls on its own.
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
  await render(<FolderSelect {...props} />);
  await userEvent.click(page.getByRole("combobox", { name: "Folder" }));
  const listbox = page.getByRole("listbox");
  await expect.element(listbox).toBeVisible();
  await new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });
  return listbox.element();
}

it.each([
  ["no value", undefined],
  ["a value far down the list", "folder-55"],
])("keeps a long list inside the window with %s", async (_, defaultValue) => {
  const rect = (await open({ defaultValue })).getBoundingClientRect();

  expect(rect.top).toBeGreaterThanOrEqual(0);
  expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(document.scrollingElement?.scrollTop).toBe(0);
});

function FieldSelect() {
  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Popup>
          <div style={{ height: 420 }} />
          <Select.Root items={FOLDERS} defaultValue="folder-0">
            <Select.Trigger aria-label="Field">
              <Select.Value />
            </Select.Trigger>
            <Select.Portal>
              <Select.Positioner>
                <Select.Popup>
                  <Select.Items items={FOLDERS} />
                </Select.Popup>
              </Select.Positioner>
            </Select.Portal>
          </Select.Root>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

it("keeps a list that opens upward inside the window when its available height stays at the placeholder (#1268)", async () => {
  // In the app the list kept Base UI's `100vh` placeholder height, so it opened past the top of the window.
  // The important rule outranks the inline value Base UI measures, holding the list at that placeholder.
  const placeholder = document.createElement("style");
  placeholder.textContent =
    "[data-type='select'] { --available-height: 100vh !important; }";
  document.head.append(placeholder);
  onTestFinished(() => placeholder.remove());
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
  await render(<FieldSelect />);
  const trigger = page.getByRole("combobox", { name: "Field" });
  await userEvent.click(trigger);
  const listbox = page.getByRole("listbox");
  await expect.element(listbox).toBeVisible();
  const anchor = trigger.element().getBoundingClientRect();
  // Opened upward, it settles between the window's top edge and the trigger.
  await expect
    .poll(() => {
      const { top, bottom } = listbox.element().getBoundingClientRect();
      return { above: bottom <= anchor.top, clear: top >= 8 };
    })
    .toEqual({ above: true, clear: true });

  for (const [key, label] of [
    ["{End}", "Parent › Child › Folder 60"],
    ["{Home}", "Parent › Child › Folder 1"],
  ] as const) {
    await userEvent.keyboard(key);
    const option = page.getByRole("option", { name: label });
    await expect.element(option).toHaveAttribute("data-highlighted");
    // The list scrolls smoothly to the highlighted option.
    await expect
      .poll(
        () => {
          const list = listbox.element().getBoundingClientRect();
          const rect = option.element().getBoundingClientRect();
          return rect.top >= list.top && rect.bottom <= list.bottom;
        },
        { timeout: 3000 },
      )
      .toBe(true);
  }
});
