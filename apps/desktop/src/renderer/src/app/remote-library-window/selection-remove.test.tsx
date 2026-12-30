import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  click,
  connect,
  dialogButton,
  inPanel,
  mount,
  page,
  panel,
  settle,
  threeSaves,
  unmount,
} from "./test/harness";

/** Three Saves: two tagged "coastal" and filed in the first folder, one neither. */
function taggedServer() {
  const fake = threeSaves();
  for (const save of fake.stored.slice(0, 2)) {
    save.tags = ["coastal", "keep"];
    save.folderIds = ["folder-1"];
  }
  return fake;
}

/** A button in the selection panel, by its accessible name. */
function labelled(name: string) {
  const found = panel()?.querySelector<HTMLButtonElement>(
    `button[aria-label="${name}"]`,
  );
  if (!found) throw new Error(`No ${name} in the selection`);
  return found;
}

async function selectThree() {
  await click("Harbour lights");
  await click("Salt marsh", { shiftKey: true });
}

function press(key: string, init: KeyboardEventInit = {}) {
  return act(async () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, ...init }),
    );
  });
}

describe("Remote Library window selection: removing and Select All", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("takes a tag off the selected Saves only after asking, and says how many changed", async () => {
    const { api, calls, stored } = taggedServer();
    window.pondRemoteLibrary = api;
    await connect();
    await selectThree();

    await act(async () => labelled("Remove tag coastal from selected").click());
    /** Nothing is sent until the dialog is answered, and it says this can't be undone here. */
    expect(calls.filter((call) => call.startsWith("many"))).toEqual([]);
    expect(document.body.textContent).toContain(
      'Remove "coastal" From 2 Saves',
    );
    expect(document.body.textContent).toContain(
      "This can't be undone from this window.",
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(calls.filter((call) => call.startsWith("many"))).toEqual([]);
    expect(stored[0]?.tags).toEqual(["coastal", "keep"]);

    await act(async () => labelled("Remove tag coastal from selected").click());
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(calls).toContain(
      'many {"kind":"tags","ids":["save-1","save-2","save-3"],"add":[],"remove":["coastal"]}',
    );
    expect(stored.map((save) => save.tags.join())).toEqual([
      "keep",
      "keep",
      "",
    ]);
    expect(page().textContent).toContain('Removed "coastal" from 2 Saves.');
    /** The tag is gone from the panel; the other stays. */
    expect(
      panel()?.querySelector('[aria-label="Remove tag coastal from selected"]'),
    ).toBeNull();
    expect(labelled("Remove tag keep from selected")).toBeTruthy();
  });

  it("takes the selected Saves out of a folder only after asking", async () => {
    const { api, calls, stored } = taggedServer();
    window.pondRemoteLibrary = api;
    await connect();
    await selectThree();
    const name = panel()
      ?.querySelector('button[aria-label^="Remove selected from folder "]')
      ?.getAttribute("aria-label")
      ?.replace("Remove selected from folder ", "");
    if (!name) throw new Error("No folder on the selection");

    await act(async () =>
      labelled(`Remove selected from folder ${name}`).click(),
    );
    expect(document.body.textContent).toContain(
      `Remove 2 Saves From "${name}"`,
    );
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(calls).toContain(
      'many {"kind":"folders","ids":["save-1","save-2","save-3"],"add":[],"remove":["folder-1"]}',
    );
    expect(stored.map((save) => save.folderIds.join())).toEqual(["", "", ""]);
    expect(page().textContent).toContain(`Removed 2 Saves from "${name}".`);
  });

  it("keeps the tag and says why when the server doesn't answer", async () => {
    const { api, many, stored } = taggedServer();
    window.pondRemoteLibrary = api;
    await connect();
    await selectThree();
    many.unreachable = true;
    await act(async () => labelled("Remove tag coastal from selected").click());
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(page().textContent).toContain("The server didn't answer.");
    expect(stored[0]?.tags).toEqual(["coastal", "keep"]);
    expect(labelled("Remove tag coastal from selected")).toBeTruthy();
  });

  it("selects every listed Save with Command-A or Control-A, and from the panel", async () => {
    const { api } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await press("a", { metaKey: true });
    expect(panel()?.textContent).toContain("3 Saves Selected");
    /** With everything selected there is nothing more to select. */
    expect(panel()?.textContent).not.toContain("Select All");

    await act(async () => inPanel("Clear").click());
    expect(panel()).toBeNull();
    await press("a", { ctrlKey: true });
    expect(panel()?.textContent).toContain("3 Saves Selected");

    await act(async () => inPanel("Clear").click());
    await click("Harbour lights");
    await click("Granite steps", { metaKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");
    await act(async () => inPanel("Select All").click());
    expect(panel()?.textContent).toContain("3 Saves Selected");
  });

  it("leaves Command-A to the field being typed in, and to an open dialog", async () => {
    const { api } = taggedServer();
    window.pondRemoteLibrary = api;
    await connect();
    const search = page().querySelector<HTMLInputElement>("input");
    if (!search) throw new Error("No field");
    search.focus();
    await press("a", { metaKey: true });
    expect(panel()).toBeNull();
    search.blur();

    await press("a");
    expect(panel()).toBeNull();

    await selectThree();
    await act(async () => inPanel("Clear").click());
    await click("Harbour lights");
    await click("Granite steps", { metaKey: true });
    await act(async () => labelled("Remove tag coastal from selected").click());
    await press("a", { metaKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");
    /** Escape closes the dialog; it doesn't also clear the selection behind it. */
    await press("Escape");
    expect(panel()?.textContent).toContain("2 Saves Selected");
    await act(async () => dialogButton("Cancel").click());
  });
});
