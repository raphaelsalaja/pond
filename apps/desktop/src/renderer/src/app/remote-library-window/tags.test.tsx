import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mount,
  unmount,
  answer,
  button,
  choose,
  chooseIn,
  connect,
  details,
  dialogButton,
  fakeApi,
  field,
  offered,
  settle,
  sidebarRows,
  submit,
  tagNames,
  tagsSection,
  type,
} from "./test/harness";

describe("Remote Library window tags", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("renames, merges and removes tags on the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    expect(sidebarRows("Tags")).toEqual(["coastal3", "seaside1"]);

    await choose("Actions for tag seaside", "Rename");
    await answer("shore", "Rename");
    expect(calls).toContain(
      '{"kind":"tag.rename","from":"seaside","to":"shore"}',
    );
    expect(sidebarRows("Tags")).toEqual(["coastal3", "shore1"]);

    /** Merging offers only the other tags, asks first, and sends nothing on Cancel. */
    await choose("Actions for tag shore", "Merge Into");
    expect(
      offered([
        "Rename",
        "Merge Into",
        "Add to Group",
        "New Smart Folder",
        "Remove Tag",
      ]),
    ).toEqual(["coastal"]);
    await act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await settle();
    await chooseIn("Actions for tag shore", "Merge Into", "coastal");
    const question = document.body.querySelector('[role="alertdialog"]');
    expect(question?.textContent).toContain('Merge "shore" Into "coastal"');
    expect(question?.textContent).toContain(
      '1 Save changes from "shore" to "coastal", and "shore" is removed.',
    );
    expect(question?.textContent).toContain(
      "This can't be undone from this window.",
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(calls.some((call) => call.includes("tag.merge"))).toBe(false);

    await chooseIn("Actions for tag shore", "Merge Into", "coastal");
    await act(async () => dialogButton("Merge").click());
    await settle();
    expect(calls).toContain(
      '{"kind":"tag.merge","from":["shore"],"to":"coastal"}',
    );
    expect(sidebarRows("Tags")).toEqual(["coastal3"]);

    /** Removing asks first, the way the Library window does, and sends nothing on Cancel. */
    await choose("Actions for tag coastal", "Remove Tag");
    expect(document.body.textContent).toContain(
      '"coastal" will be removed from every save.',
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(calls.some((call) => call.includes("tag.delete"))).toBe(false);

    await choose("Actions for tag coastal", "Remove Tag");
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(calls).toContain('{"kind":"tag.delete","name":"coastal"}');
    expect(sidebarRows("Tags")).toEqual([]);
  });

  it("asks before a rename onto another tag's name, and sends it as a merge", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();

    await choose("Actions for tag seaside", "Rename");
    await answer(" Coastal ", "Rename");
    /** Nothing is sent until the merge is confirmed. */
    expect(calls.some((call) => call.includes('"kind":"tag.'))).toBe(false);
    const question = document.body.querySelector('[role="alertdialog"]');
    expect(question?.textContent).toContain('Merge "seaside" Into "coastal"');
    expect(question?.textContent).toContain(
      "This can't be undone from this window.",
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(calls.some((call) => call.includes('"kind":"tag.'))).toBe(false);
    expect(sidebarRows("Tags")).toEqual(["coastal3", "seaside1"]);

    await choose("Actions for tag seaside", "Rename");
    await answer("coastal", "Rename");
    await act(async () => dialogButton("Merge").click());
    await settle();
    expect(calls).toContain(
      '{"kind":"tag.merge","from":["seaside"],"to":"coastal"}',
    );
    expect(calls.some((call) => call.includes("tag.rename"))).toBe(false);
    expect(sidebarRows("Tags")).toEqual(["coastal3"]);
  });

  it("shows a tag's name as the server stored it, and says when nothing changed", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();

    /** The server strips what a tag name can't hold, so the window says what it kept. */
    await choose("Actions for tag seaside", "Rename");
    await answer("R&D", "Rename");
    expect(calls).toContain('{"kind":"tag.rename","from":"seaside","to":"RD"}');
    expect(sidebarRows("Tags")).toEqual(["coastal3", "RD1"]);
    expect(tagsSection()).toContain('Renamed to "RD".');

    /** A name with nothing left once stripped is refused before anything is sent. */
    await choose("Actions for tag RD", "Rename");
    await answer("!!!", "Rename");
    expect(document.body.textContent).toContain(
      "Enter a tag name with letters or numbers.",
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();

    /** The same name once stored changes nothing, and the dialog says so instead of closing. */
    const before = calls.length;
    await choose("Actions for tag coastal", "Rename");
    await answer("coastal!", "Rename");
    expect(calls.slice(before)).toEqual([
      '{"kind":"tag.rename","from":"coastal","to":"coastal"}',
    ]);
    expect(document.body.textContent).toContain(
      "Nothing changed on the server.",
    );
    expect(
      document.body.querySelector<HTMLInputElement>('[role="dialog"] input'),
    ).not.toBeNull();
  });

  it("says nothing changed when a tag was removed elsewhere, and drops it from the list", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    /** Another client removes the tag while this window still lists it. */
    await api.organize({ kind: "tag.delete", name: "seaside" });

    await choose("Actions for tag seaside", "Remove Tag");
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(document.body.textContent).toContain(
      "Nothing changed on the server.",
    );
    expect(sidebarRows("Tags")).toEqual(["coastal3"]);
  });

  it("refuses a second tag group of the same name in the dialog", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("New Group").click());
    await settle();
    await answer("Places", "Create");
    await act(async () => button("New Group").click());
    await settle();
    await answer("places", "Create");
    expect(document.body.textContent).toContain(
      "A tag group with that name already exists.",
    );
    expect(sidebarRows("Tag Groups")).toEqual(["Places0"]);
  });

  it("reads the tags again only after an edit that changes a Save's tags", async () => {
    const { api, reads } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    const before = reads.tags;
    await act(async () =>
      details()
        ?.querySelector<HTMLElement>('[role="radio"][aria-label="4 Stars"]')
        ?.click(),
    );
    await settle();
    expect(reads.tags).toBe(before);

    await type(field("Add Tag"), "dock");
    await submit(field("Add Tag"));
    expect(reads.tags).toBe(before + 1);
    expect(sidebarRows("Tags")).toContain("dock1");
  });

  it("keeps a renamed tag when an older tag edit's answer arrives after it", async () => {
    const { api, holdTags } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();
    await type(field("Add Tag"), "seaside");
    await submit(field("Add Tag"));
    expect(tagNames()).toEqual(["seaside"]);

    /** The server applies the edit and reads the Save back, but the answer is slow. */
    const release = holdTags();
    await type(field("Add Tag"), "dock");
    await act(async () => {
      field("Add Tag").form?.requestSubmit();
    });

    await choose("Actions for tag seaside", "Rename");
    await answer("shore", "Rename");
    expect(tagNames()).toEqual(["shore", "dock"]);

    /** The slow answer still names the tag "seaside"; it must not put that back. */
    await act(async () => release());
    await settle();
    await settle();
    expect(tagNames()).toEqual(["shore", "dock"]);
  });

  it("makes tag groups and moves tags in and out of them", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();

    /** A group that doesn't exist is refused, and the reason shows in the dialog. */
    await choose("Actions for tag coastal", "Add to Group");
    await answer("Places", "Add");
    expect(document.body.textContent).toContain("Tag group not found.");
    await act(async () => dialogButton("Cancel").click());
    await settle();

    await act(async () => button("New Group").click());
    await settle();
    await answer("Places", "Create");
    expect(sidebarRows("Tag Groups")).toEqual(["Places0"]);

    await choose("Actions for tag coastal", "Add to Group");
    await answer("Places", "Add");
    expect(calls).toContain(
      '{"kind":"group.add","tag":"coastal","group":"Places"}',
    );
    expect(sidebarRows("Tag Groups")).toEqual(["Places1", "coastal3"]);

    await choose("Actions for coastal in Places", "Remove from Group");
    expect(calls).toContain(
      '{"kind":"group.remove","tag":"coastal","group":"Places"}',
    );
    expect(sidebarRows("Tag Groups")).toEqual(["Places0"]);

    await choose("Actions for group Places", "Rename");
    await answer("Coasts", "Rename");
    expect(sidebarRows("Tag Groups")).toEqual(["Coasts0"]);

    await choose("Actions for group Coasts", "Remove Group");
    expect(calls).toContain('{"kind":"group.delete","name":"Coasts"}');
    expect(sidebarRows("Tag Groups")).toEqual([]);
    expect(sidebarRows("Tags")).toEqual(["coastal3", "seaside1"]);
  });
});
