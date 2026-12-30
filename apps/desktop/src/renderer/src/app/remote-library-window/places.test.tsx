import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  button,
  click,
  comeForward,
  connect,
  details,
  mount,
  open,
  page,
  panel,
  remoteSave,
  settle,
  sidebarRow,
  threeSaves,
  titles,
  unmount,
} from "./test/harness";

/** A server with one Save in Trash and two of its three live Saves filed, tagged or waiting for review. */
function sortedServer() {
  const fake = threeSaves();
  const [first, second, third] = fake.stored;
  if (!first || !second || !third) throw new Error("Three Saves are needed");
  second.folderIds = ["folder-1"];
  second.tags = ["coastal"];
  fake.inbox.add(third.id);
  fake.trash.push(
    remoteSave("save-9", "Old chart", "https://example.com/chart"),
  );
  return fake;
}

/** Every button on the page, by its name. */
function buttonNames() {
  return [...document.body.querySelectorAll("button")].map((element) =>
    element.textContent?.trim(),
  );
}

describe("Remote Library window fixed lists", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("lists the Inbox, Uncategorized, Untagged and Trash", async () => {
    const { api, calls, stored } = sortedServer();
    /** A link pasted a moment ago is still being fetched, so the server's query leaves it out. */
    const fetching = remoteSave(
      "save-4",
      "Half fetched",
      "https://example.com/half",
    );
    fetching.status = "ingesting";
    stored.push(fetching);
    window.pondRemoteLibrary = api;
    await connect();

    await open("Library", "Inbox");
    expect(calls).toContain('browse {"kind":"place","place":"inbox"}');
    expect(titles()).toHaveLength(1);
    expect(titles().join()).toContain("Salt marsh");
    expect(sidebarRow("Library", "Inbox").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(button("All Saves").getAttribute("aria-pressed")).toBe("false");

    await open("Library", "Uncategorized");
    expect(titles().join()).toContain("Harbour lights");
    expect(titles().join()).toContain("Salt marsh");
    expect(titles().join()).not.toContain("Granite steps");
    expect(titles().join()).not.toContain("Half fetched");

    await open("Library", "Untagged");
    expect(titles()).toHaveLength(2);
    expect(titles().join()).not.toContain("Granite steps");

    await open("Library", "Trash");
    expect(titles()).toHaveLength(1);
    expect(titles().join()).toContain("Old chart");

    /** A fixed list is always on the server, so coming forward never leaves it. */
    await comeForward();
    expect(sidebarRow("Library", "Trash").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(page().textContent).not.toContain("no longer on the server");
  });

  it("says so when a fixed list holds nothing", async () => {
    const { api } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await open("Library", "Trash");
    expect(page().textContent).toContain("Trash Is Empty");
    await open("Library", "Inbox");
    expect(page().textContent).toContain("Inbox Is Empty");
  });

  it("brings one Save back from Trash, and offers nothing that deletes for good", async () => {
    const { api, calls, stored, trash } = sortedServer();
    window.pondRemoteLibrary = api;
    await connect();
    await open("Library", "Trash");
    await click("Old chart");

    /** A Save in Trash can be restored, not edited. */
    expect(details()?.textContent).toContain("In Trash on the server.");
    expect(details()?.querySelector('input[aria-label="Add Tag"]')).toBeNull();
    expect(details()?.querySelector('textarea[aria-label="Note"]')).toBeNull();
    for (const name of buttonNames()) {
      expect(name).not.toMatch(/Delete|Empty Trash|Move to Trash/);
    }

    await act(async () => button("Restore from Trash").click());
    await settle();
    expect(calls).toContain('many {"kind":"restore","ids":["save-9"]}');
    expect(trash).toEqual([]);
    expect(stored.map((save) => save.id)).toContain("save-9");
    expect(page().textContent).toContain("1 Save is back in the Library.");
    expect(page().textContent).toContain("Trash Is Empty");
    expect(details()).toBeNull();
  });

  it("brings several Saves back from Trash, and says when one was deleted for good meanwhile", async () => {
    const { api, calls, stored, trash } = sortedServer();
    trash.push(remoteSave("save-8", "Old map", "https://example.com/map"));
    window.pondRemoteLibrary = api;
    await connect();
    await open("Library", "Trash");
    await click("Old chart");
    await click("Old map", { metaKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");
    expect(panel()?.textContent).not.toContain("Move to Trash");
    expect(panel()?.querySelector("input")).toBeNull();

    /** Someone deletes one of them for good on the server first. */
    trash.splice(
      trash.findIndex((save) => save.id === "save-8"),
      1,
    );
    await act(async () => button("Restore from Trash").click());
    await settle();
    expect(calls).toContain(
      'many {"kind":"restore","ids":["save-9","save-8"]}',
    );
    expect(stored.map((save) => save.id)).toContain("save-9");
    expect(page().textContent).toContain(
      "1 Save is back. 1 was deleted for good on the server.",
    );
    expect(panel()).toBeNull();
  });

  it("leaves the Saves in Trash and says why when the server doesn't answer", async () => {
    const { api, many, trash } = sortedServer();
    window.pondRemoteLibrary = api;
    await connect();
    await open("Library", "Trash");
    await click("Old chart");
    many.unreachable = true;
    await act(async () => button("Restore from Trash").click());
    await settle();
    expect(page().textContent).toContain("The server didn't answer.");
    expect(trash.map((save) => save.id)).toEqual(["save-9"]);
    expect(titles().join()).toContain("Old chart");
  });

  it("keeps All Saves when Trash, asked for first, answers late", async () => {
    const { api, holdBrowse } = sortedServer();
    window.pondRemoteLibrary = api;
    await connect();
    const release = holdBrowse();
    await act(async () => sidebarRow("Library", "Trash").click());
    await act(async () => button("All Saves").click());
    await settle();
    await act(async () => release());
    await settle();
    expect(button("All Saves").getAttribute("aria-pressed")).toBe("true");
    expect(titles().join()).toContain("Harbour lights");
    expect(titles().join()).not.toContain("Old chart");
  });

  it("stops offering Undo once a Save is restored from the Trash list", async () => {
    const { api, calls } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    /** Two go to Trash in one edit; one of them is then restored by hand. */
    await click("Harbour lights");
    await click("Granite steps", { metaKey: true });
    await act(async () => button("Move to Trash").click());
    await settle();
    expect(page().textContent).toContain(
      "Moved 2 Saves to Trash on the server.",
    );
    expect(buttonNames()).toContain("Undo");

    await open("Library", "Trash");
    await click("Harbour lights");
    await act(async () => button("Restore from Trash").click());
    await settle();
    expect(page().textContent).toContain("1 Save is back in the Library.");
    /** Undo beside this notice would read as undoing the restore; the other Save is still listed to restore. */
    expect(buttonNames()).not.toContain("Undo");
    expect(titles().join()).toContain("Granite steps");
    expect(
      calls.filter((call) => call.startsWith('many {"kind":"restore"')),
    ).toEqual(['many {"kind":"restore","ids":["save-1"]}']);
  });
});
