import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  answer,
  choose,
  chooseIn,
  connect,
  fakeApi,
  folderRows,
  mount,
  offered,
  page,
  settle,
  unmount,
} from "./test/harness";

/** A server with Coast, Hills and Rivers at the top level and Tide Pools inside Coast. */
async function fourFolders() {
  const fake = fakeApi();
  window.pondRemoteLibrary = fake.api;
  await connect();
  for (const name of ["Hills", "Rivers"]) {
    const opener = [...page().querySelectorAll("button")].find(
      (element) => element.textContent?.trim() === "New Folder",
    );
    opener?.click();
    await settle();
    await answer(name, "Create");
  }
  await choose("Actions for Coast", "New Subfolder");
  await answer("Tide Pools", "Create");
  fake.calls.length = 0;
  return fake;
}

/** How deep a folder's row is indented, by its name. */
function depth(name: string) {
  return [
    ...page().querySelectorAll<HTMLElement>('nav[aria-label="Folders"] li'),
  ]
    .find((row) => row.textContent?.startsWith(name))
    ?.style.getPropertyValue("--depth");
}

/** The button that opens a folder's menu. */
function opener(name: string) {
  return document.body.querySelector<HTMLButtonElement>(
    `button[aria-label="Actions for ${name}"]`,
  );
}

/** The names a menu shows right now. */
function menuItems() {
  return offered([]);
}

describe("Remote Library window folders: Move To and reorder", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("moves a folder into another folder and back to the top level", async () => {
    const { calls } = await fourFolders();
    expect(folderRows()).toEqual([
      "Coast0",
      "Tide Pools0",
      "Hills0",
      "Rivers0",
    ]);

    await chooseIn("Actions for Hills", "Move To", "Coast / Tide Pools");
    expect(calls).toContain(
      '{"kind":"folder.move","id":"folder-2","parentId":"folder-4"}',
    );
    expect(folderRows()).toEqual([
      "Coast0",
      "Tide Pools0",
      "Hills0",
      "Rivers0",
    ]);
    /** It now sits under Tide Pools, one level deeper than it. */
    expect(depth("Hills")).toBe("2");

    await chooseIn("Actions for Hills", "Move To", "Top Level");
    expect(calls).toContain(
      '{"kind":"folder.move","id":"folder-2","parentId":null}',
    );
    expect(depth("Hills")).toBe("0");
    expect(folderRows()).toEqual([
      "Coast0",
      "Tide Pools0",
      "Rivers0",
      "Hills0",
    ]);
  });

  it("never offers a folder itself, its subfolders or where it already is", async () => {
    await fourFolders();
    await choose("Actions for Coast", "Move To");
    const forCoast = menuItems();
    expect(forCoast).toContain("Hills");
    expect(forCoast).toContain("Rivers");
    expect(forCoast).not.toContain("Coast");
    expect(forCoast).not.toContain("Coast / Tide Pools");
    /** Coast is at the top level already. */
    expect(forCoast).not.toContain("Top Level");
  });

  it("offers Top Level, and not its own parent, to a subfolder", async () => {
    await fourFolders();
    await choose("Actions for Tide Pools", "Move To");
    const forPools = menuItems();
    expect(forPools).toContain("Top Level");
    expect(forPools).toContain("Hills");
    expect(forPools).not.toContain("Coast");
    expect(forPools).not.toContain("Coast / Tide Pools");
  });

  it("reorders a folder among its siblings, and offers no move past either end", async () => {
    const { calls } = await fourFolders();
    await choose("Actions for Coast", "Move Down");
    /** Down one place is before the sibling after next. */
    expect(calls).toContain(
      '{"kind":"folder.move","id":"folder-1","parentId":null,"beforeId":"folder-3"}',
    );
    expect(folderRows()).toEqual([
      "Hills0",
      "Coast0",
      "Tide Pools0",
      "Rivers0",
    ]);

    await choose("Actions for Rivers", "Move Up");
    expect(calls).toContain(
      '{"kind":"folder.move","id":"folder-3","parentId":null,"beforeId":"folder-1"}',
    );
    expect(folderRows()).toEqual([
      "Hills0",
      "Rivers0",
      "Coast0",
      "Tide Pools0",
    ]);

    /** Down from second to last goes to the end, with no sibling to go before. */
    await choose("Actions for Rivers", "Move Down");
    expect(calls).toContain(
      '{"kind":"folder.move","id":"folder-3","parentId":null}',
    );
    expect(folderRows()).toEqual([
      "Hills0",
      "Coast0",
      "Tide Pools0",
      "Rivers0",
    ]);

    opener("Hills")?.click();
    await settle();
    expect(menuItems()).not.toContain("Move Up");
    expect(menuItems()).toContain("Move Down");
  });

  it("offers an only child no reorder", async () => {
    await fourFolders();
    opener("Tide Pools")?.click();
    await settle();
    expect(menuItems()).not.toContain("Move Up");
    expect(menuItems()).not.toContain("Move Down");
  });

  it("says why under the folders when the server refuses a move, and leaves them as they were", async () => {
    const { api } = await fourFolders();
    const before = folderRows();
    /** Someone removes the destination on the server before the move arrives. */
    const organize = api.organize.bind(api);
    await organize({ kind: "folder.delete", id: "folder-3" });
    await chooseIn("Actions for Hills", "Move To", "Rivers");
    expect(
      page().querySelector('nav[aria-label="Folders"] [role="alert"]')
        ?.textContent,
    ).toBe("Destination folder no longer exists.");
    expect(folderRows()).toEqual(before);
  });
});
