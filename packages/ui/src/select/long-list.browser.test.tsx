import { afterEach, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { Select } from ".";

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
