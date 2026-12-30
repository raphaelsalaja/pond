import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  answer,
  button,
  click,
  connect,
  details,
  dialogButton,
  mount,
  remoteSave,
  settle,
  threeSaves,
  titles,
  unmount,
  open,
} from "./test/harness";

async function openRename() {
  await act(async () => button("Rename").click());
  await settle();
}

describe("Remote Library window: renaming a Save", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("renames the selected Save on the server and shows the new name in the list", async () => {
    const { api, calls, stored } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await click("Harbour lights");

    await openRename();
    /** The dialog starts from the name the Save has. */
    expect(
      document.body.querySelector<HTMLInputElement>('[role="dialog"] input')
        ?.value,
    ).toBe("Harbour lights");
    await answer("  Harbour at dusk  ", "Rename");
    expect(calls).toContain(
      '{"kind":"title","id":"save-1","title":"Harbour at dusk"}',
    );
    expect(stored[0]?.title).toBe("Harbour at dusk");
    expect(details()?.querySelector("h2")?.textContent).toBe("Harbour at dusk");
    expect(titles().join()).toContain("Harbour at dusk");
    expect(titles().join()).not.toContain("Harbour lights");
  });

  it("sends nothing for the same name, and refuses a name over 200 characters without cutting it", async () => {
    const { api, calls } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await click("Harbour lights");
    const sent = () => calls.filter((call) => call.includes('"kind":"title"'));

    await openRename();
    await answer("Harbour lights", "Rename");
    expect(sent()).toEqual([]);

    await openRename();
    await answer("a".repeat(201), "Rename");
    expect(document.body.textContent).toContain(
      "A name holds up to 200 characters.",
    );
    expect(sent()).toEqual([]);
    /** The dialog keeps what was typed, whole. */
    expect(
      document.body.querySelector<HTMLInputElement>('[role="dialog"] input')
        ?.value,
    ).toHaveLength(201);
    await act(async () => dialogButton("Cancel").click());
    await settle();

    await openRename();
    await answer("a".repeat(200), "Rename");
    expect(sent()).toHaveLength(1);
  });

  it("keeps the dialog open with the reason when the server refuses the name", async () => {
    const { api, stored } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await click("Harbour lights");
    await openRename();
    await answer("Refused", "Rename");
    expect(document.body.textContent).toContain(
      "The server refused that name.",
    );
    expect(stored[0]?.title).toBe("Harbour lights");
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(details()?.querySelector("h2")?.textContent).toBe("Harbour lights");
  });

  it("offers no Rename for a Save in Trash", async () => {
    const { api, trash } = threeSaves();
    trash.push(remoteSave("save-9", "Old chart", "https://example.com/chart"));
    window.pondRemoteLibrary = api;
    await connect();
    await open("Library", "Trash");
    await click("Old chart");
    expect(
      [...(details()?.querySelectorAll("button") ?? [])].map((element) =>
        element.textContent?.trim(),
      ),
    ).not.toContain("Rename");
  });
});
