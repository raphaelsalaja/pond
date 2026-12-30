import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  answer,
  button,
  choose,
  chooseIn,
  connect,
  dialogButton,
  fakeApi,
  mount,
  offered,
  settle,
  sidebarRows,
  tagsSection,
  unmount,
} from "./test/harness";

/** A connected window on a server with the groups Places and Weather. */
async function withGroups() {
  const fake = fakeApi();
  window.pondRemoteLibrary = fake.api;
  await connect();
  for (const name of ["Places", "Weather"]) {
    await act(async () => button("New Group").click());
    await settle();
    await answer(name, "Create");
  }
  fake.calls.length = 0;
  return fake;
}

/** Picks an item from the menu that is already open. */
async function pickOpen(item: string) {
  const entry = [
    ...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((element) => element.textContent?.trim() === item);
  if (!entry) throw new Error(`No menu item ${item}`);
  await act(async () => entry.click());
  await settle();
}

describe("Remote Library window tag tools", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("makes a tag no Save has, and says what the server stored when it differs", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();

    await act(async () => button("New Tag").click());
    await settle();
    await answer("Low Tide!", "Create");
    /** The stored name is what is sent, never the typed one cut short. */
    expect(calls).toContain('{"kind":"tag.create","name":"Low Tide"}');
    expect(sidebarRows("Tags")).toContain("Low Tide0");
    expect(tagsSection()).toContain('Created "Low Tide".');

    /** A name a tag already has is refused in the dialog, which stays open. */
    await act(async () => button("New Tag").click());
    await settle();
    await answer("coastal", "Create");
    expect(document.body.textContent).toContain(
      "A tag with that name already exists.",
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();

    /** A name with nothing the server keeps never reaches it. */
    const before = calls.length;
    await act(async () => button("New Tag").click());
    await settle();
    await answer("!!!", "Create");
    expect(document.body.textContent).toContain(
      "Enter a tag name with letters or numbers.",
    );
    expect(calls).toHaveLength(before);
  });

  it("offers the groups a tag isn't in, and adds it without typing a name", async () => {
    const { calls } = await withGroups();
    await choose("Actions for tag coastal", "Add to Group");
    expect(
      offered([
        "Rename",
        "Merge Into",
        "Add to Group",
        "Convert to Group",
        "New Smart Folder",
        "Remove Tag",
      ]),
    ).toEqual(["Places", "Weather", "New Group"]);
    await pickOpen("Weather");
    expect(calls).toContain(
      '{"kind":"group.add","tag":"coastal","group":"Weather"}',
    );
    expect(sidebarRows("Tag Groups")).toEqual([
      "Places0",
      "Weather1",
      "coastal3",
    ]);

    /** A group that already holds the tag is no longer offered. */
    await choose("Actions for tag coastal", "Add to Group");
    expect(offered([])).not.toContain("Weather");
    expect(offered([])).toContain("Places");
  });

  it("adds a tag to a group made on the spot", async () => {
    const { calls } = await withGroups();
    await chooseIn("Actions for tag seaside", "Add to Group", "New Group");
    await answer("Shore", "Create");
    expect(calls.slice(-2)).toEqual([
      '{"kind":"group.create","name":"Shore"}',
      '{"kind":"group.add","tag":"seaside","group":"Shore"}',
    ]);
    expect(sidebarRows("Tag Groups")).toContain("Shore1");

    /** A name a group already has is refused in the dialog and adds nothing. */
    await chooseIn("Actions for tag coastal", "Add to Group", "New Group");
    await answer("Places", "Create");
    expect(document.body.textContent).toContain(
      "A tag group with that name already exists.",
    );
    expect(calls.some((call) => call.includes('"tag":"coastal"'))).toBe(false);
    await act(async () => dialogButton("Cancel").click());
  });

  it("adds the tag on a retry when the group was made but adding the tag was refused", async () => {
    const { calls, refusing } = await withGroups();
    refusing.add("group.add");
    await chooseIn("Actions for tag seaside", "Add to Group", "New Group");
    await answer("Shore", "Create");
    /** The group exists by now; the dialog stays open and says the tag wasn't added. */
    expect(document.body.textContent).toContain("The server didn't answer.");
    expect(sidebarRows("Tag Groups")).toContain("Shore0");

    await act(async () => dialogButton("Create").click());
    await settle();
    expect(document.body.textContent).not.toContain(
      "A tag group with that name already exists.",
    );
    expect(calls).toEqual([
      '{"kind":"group.create","name":"Shore"}',
      '{"kind":"group.add","tag":"seaside","group":"Shore"}',
      '{"kind":"group.add","tag":"seaside","group":"Shore"}',
    ]);
    expect(sidebarRows("Tag Groups")).toContain("Shore1");
  });

  it("says why under the groups when a group was removed elsewhere before a tag is added to it", async () => {
    const { api } = await withGroups();
    await api.organize({ kind: "group.delete", name: "Weather" });
    await chooseIn("Actions for tag coastal", "Add to Group", "Weather");
    expect(
      document.body.querySelector('nav[aria-label="Tag Groups"] [role="alert"]')
        ?.textContent,
    ).toBe("Tag group not found.");
  });

  it("converts a tag to a group only after asking, and says how many Saves lose it", async () => {
    const { calls } = await withGroups();
    await choose("Actions for tag coastal", "Convert to Group");
    expect(document.body.textContent).toContain('Convert "coastal" to a Group');
    expect(document.body.textContent).toContain(
      "the tag is removed from 3 Saves. This can't be undone from this window.",
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(calls).toEqual([]);

    await choose("Actions for tag coastal", "Convert to Group");
    await act(async () => dialogButton("Convert").click());
    await settle();
    expect(calls).toContain('{"kind":"tag.toGroup","name":"coastal"}');
    expect(sidebarRows("Tag Groups")).toContain("coastal0");
    expect(sidebarRows("Tags").join()).not.toContain("coastal");
  });

  it("merges one group into another only after asking, and keeps the dialog open on a refusal", async () => {
    const { api, calls } = await withGroups();
    await chooseIn("Actions for tag coastal", "Add to Group", "Places");
    await chooseIn("Actions for tag seaside", "Add to Group", "Weather");
    calls.length = 0;

    await chooseIn("Actions for group Places", "Merge Into", "Weather");
    expect(document.body.textContent).toContain(
      'Merge "Places" Into "Weather"',
    );
    expect(document.body.textContent).toContain(
      '1 tag moves to "Weather", and the group "Places" is removed.',
    );
    expect(document.body.textContent).toContain(
      "This can't be undone from this window.",
    );
    expect(calls).toEqual([]);

    /** Someone removes the target on the server while the dialog is open. */
    await api.organize({ kind: "group.delete", name: "Weather" });
    calls.length = 0;
    await act(async () => dialogButton("Merge").click());
    await settle();
    expect(calls).toEqual([
      '{"kind":"group.merge","from":"Places","to":"Weather"}',
    ]);
    expect(document.body.textContent).toContain("Tag group not found.");
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(sidebarRows("Tag Groups")[0]).toBe("Places1");
  });

  it("moves a group's tags into the group it is merged into", async () => {
    const { calls } = await withGroups();
    await chooseIn("Actions for tag coastal", "Add to Group", "Places");
    await chooseIn("Actions for tag seaside", "Add to Group", "Weather");
    await chooseIn("Actions for group Places", "Merge Into", "Weather");
    await act(async () => dialogButton("Merge").click());
    await settle();
    expect(calls).toContain(
      '{"kind":"group.merge","from":"Places","to":"Weather"}',
    );
    expect(sidebarRows("Tag Groups")).toEqual([
      "Weather2",
      "seaside1",
      "coastal3",
    ]);
  });

  it("says so when the tag has no Saves or the group has no tags", async () => {
    await withGroups();
    await act(async () => button("New Tag").click());
    await settle();
    await answer("unused", "Create");
    await choose("Actions for tag unused", "Convert to Group");
    expect(document.body.textContent).toContain(
      'A tag group named "unused" is made, and the tag is removed. No Save has it.',
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();

    await chooseIn("Actions for group Places", "Merge Into", "Weather");
    expect(document.body.textContent).toContain(
      'The group "Places" has no tags and is removed.',
    );
    await act(async () => dialogButton("Cancel").click());
  });

  it("offers a lone group nothing to merge into", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("New Group").click());
    await settle();
    await answer("Places", "Create");
    document.body
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Actions for group Places"]',
      )
      ?.click();
    await settle();
    expect(offered([])).toEqual(["Rename", "Remove Group"]);
  });
});
