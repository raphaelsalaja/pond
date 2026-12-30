import { REMOTE_BULK_MAX } from "@shared/remote-library-contracts";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mount,
  unmount,
  button,
  card,
  click,
  comeForward,
  connect,
  details,
  fakeApi,
  inPanel,
  page,
  panel,
  remoteSave,
  settle,
  star,
  threeSaves,
  titles,
  type,
} from "./test/harness";

describe("Remote Library window selection", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("edits several selected Saves at once and brings them back from Trash together", async () => {
    const { api, calls, stored } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();

    /** One Save shows its details; Shift extends to a range and Command takes one back out. */
    await click("Harbour lights", {});
    expect(panel()).toBeNull();
    await click("Salt marsh", { shiftKey: true });
    expect(panel()?.textContent).toContain("3 Saves Selected");
    expect(page().querySelector('[aria-label="Save Details"]')).toBeNull();
    await click("Granite steps", { metaKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");

    const input = panel()?.querySelector<HTMLInputElement>(
      'input[aria-label="Add Tag to Selected"]',
    );
    if (!input) throw new Error("No tag field in the selection");
    await type(input, "tidal, shore");
    await act(async () => input.form?.requestSubmit());
    await settle();
    expect(calls).toContain(
      'many {"kind":"tags","ids":["save-1","save-3"],"add":["tidal","shore"],"remove":[]}',
    );
    expect(stored.map((save) => save.tags.join())).toEqual([
      "tidal,shore",
      "",
      "tidal,shore",
    ]);
    expect(page().textContent).toContain("Changed 2 Saves.");
    expect(input.value).toBe("");

    await act(async () => inPanel("Favorite").click());
    await settle();
    await act(async () => inPanel("Coast").click());
    await settle();
    expect(stored.map((save) => save.favorite)).toEqual([true, false, true]);
    expect(stored.map((save) => save.folderIds.join())).toEqual([
      "folder-1",
      "",
      "folder-1",
    ]);

    /** A refusal says why and leaves the selection as it was. */
    const star = panel()?.querySelector<HTMLElement>(
      '[role="radio"][aria-label="1 Star"]',
    );
    if (!star) throw new Error("No rating in the selection");
    await act(async () => star.click());
    await settle();
    expect(page().textContent).toContain("The server refused that rating.");
    expect(panel()?.textContent).toContain("2 Saves Selected");

    await act(async () => inPanel("Move to Trash").click());
    await settle();
    expect(calls).toContain('many {"kind":"trash","ids":["save-1","save-3"]}');
    expect(panel()).toBeNull();
    expect(page().textContent).toContain(
      "Moved 2 Saves to Trash on the server.",
    );
    expect(stored.map((save) => save.id)).toEqual(["save-2"]);

    await act(async () => button("Undo").click());
    await settle();
    expect(calls).toContain(
      'many {"kind":"restore","ids":["save-1","save-3"]}',
    );
    expect(stored.map((save) => save.id).sort()).toEqual([
      "save-1",
      "save-2",
      "save-3",
    ]);
    expect(panel()?.textContent).toContain("2 Saves Selected");
  });

  it("extends a Shift-click from the Save last clicked without Shift, and takes Control like Command", async () => {
    const { api, stored } = threeSaves();
    stored.push(remoteSave("save-4", "Tide table", "https://example.com/tide"));
    window.pondRemoteLibrary = api;
    await connect();

    /** Up from the third Save, then down from it again: the range turns round the Save clicked first. */
    await click("Salt marsh");
    await click("Harbour lights", { shiftKey: true });
    expect(panel()?.textContent).toContain("3 Saves Selected");
    await click("Tide table", { shiftKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");
    expect(card("Harbour lights").getAttribute("aria-pressed")).toBe("false");
    expect(card("Salt marsh").getAttribute("aria-pressed")).toBe("true");
    expect(card("Tide table").getAttribute("aria-pressed")).toBe("true");

    /** Control adds one Save and takes it out again, and Escape clears the lot. */
    await click("Harbour lights", { ctrlKey: true });
    expect(panel()?.textContent).toContain("3 Saves Selected");
    await click("Harbour lights", { ctrlKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(panel()).toBeNull();
    expect(card("Salt marsh").getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the Saves still listed selected when one of them leaves, and extends from them", async () => {
    const { api, stored, trash } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await click("Harbour lights");
    await click("Granite steps", { metaKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");

    /** Another client trashes the Save clicked last. One is left, so its details show. */
    const [gone] = stored.splice(1, 1);
    if (gone) trash.push(gone);
    await comeForward();
    expect(panel()).toBeNull();
    expect(details()?.textContent).toContain("Harbour lights");

    /** Shift-click still has a Save to extend from. */
    await click("Salt marsh", { shiftKey: true });
    expect(panel()?.textContent).toContain("2 Saves Selected");
  });

  it("stops at the most Saves one edit changes and says so", async () => {
    const { api, stored } = fakeApi();
    for (let index = 2; index <= REMOTE_BULK_MAX + 2; index += 1) {
      stored.push(
        remoteSave(
          `save-${index}`,
          `Card ${index}`,
          `https://example.com/${index}`,
        ),
      );
    }
    window.pondRemoteLibrary = api;
    await connect();
    const last = `Card ${REMOTE_BULK_MAX + 2}`;
    await click("Harbour lights");
    await click(last, { shiftKey: true });
    expect(panel()?.textContent).toContain(`${REMOTE_BULK_MAX} Saves Selected`);
    expect(page().textContent).toContain(
      `You can select up to ${REMOTE_BULK_MAX} Saves at once.`,
    );
    /** The Saves nearest the one clicked first are kept; none picked earlier is dropped. */
    expect(card("Harbour lights").getAttribute("aria-pressed")).toBe("true");
    expect(card(last).getAttribute("aria-pressed")).toBe("false");

    await click(last, { metaKey: true });
    expect(panel()?.textContent).toContain(`${REMOTE_BULK_MAX} Saves Selected`);
    expect(card(last).getAttribute("aria-pressed")).toBe("false");
    expect(page().textContent).toContain(
      `You can select up to ${REMOTE_BULK_MAX} Saves at once.`,
    );

    /** Select All stops at the same number, says so, and offers nothing more to select. */
    await act(async () => inPanel("Clear").click());
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "a", metaKey: true }),
      );
    });
    expect(panel()?.textContent).toContain(`${REMOTE_BULK_MAX} Saves Selected`);
    expect(panel()?.textContent).not.toContain("Select All");
    expect(card(last).getAttribute("aria-pressed")).toBe("false");
    expect(page().textContent).toContain(
      `You can select up to ${REMOTE_BULK_MAX} Saves at once.`,
    );
  });

  it("brings back only the Saves it moved to Trash, and keeps Undo until they are back", async () => {
    const { api, calls, many, stored, trash } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await click("Harbour lights");
    await click("Salt marsh", { shiftKey: true });
    expect(panel()?.textContent).toContain("3 Saves Selected");

    /** Another client moves one of them to Trash first; this window hasn't heard. */
    const [theirs] = stored.splice(1, 1);
    if (theirs) trash.push(theirs);
    await act(async () => inPanel("Move to Trash").click());
    await settle();
    expect(page().textContent).toContain(
      "Moved 2 Saves to Trash on the server.",
    );
    expect(document.activeElement).toBe(button("Undo"));

    /** The server doesn't answer: Undo stays, and says why. */
    many.unreachable = true;
    await act(async () => button("Undo").click());
    await settle();
    expect(page().textContent).toContain("The server didn't answer.");
    expect(trash.map((save) => save.id).sort()).toEqual([
      "save-1",
      "save-2",
      "save-3",
    ]);

    /** One of the two was deleted for good meanwhile: the other comes back, and the window says so. */
    trash.splice(
      trash.findIndex((save) => save.id === "save-3"),
      1,
    );
    await act(async () => button("Undo").click());
    await settle();
    expect(calls.at(-1)).toBe(
      'many {"kind":"restore","ids":["save-1","save-3"]}',
    );
    expect(stored.map((save) => save.id)).toEqual(["save-1"]);
    expect(trash.map((save) => save.id)).toEqual(["save-2"]);
    expect(page().textContent).toContain(
      "1 Save is back. 1 was deleted for good on the server.",
    );
    expect(
      [...page().querySelectorAll("button")].some(
        (element) => element.textContent === "Undo",
      ),
    ).toBe(false);
  });

  it("shows and clears the rating given to the selection, and drops its notice when the selection changes", async () => {
    const { api, calls, stored } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await click("Harbour lights");
    await click("Granite steps", { metaKey: true });
    expect(star("4 Stars").getAttribute("aria-checked")).toBe("false");
    await act(async () => star("4 Stars").click());
    await settle();
    expect(stored.map((save) => save.rating)).toEqual([4, 4, null]);
    expect(star("4 Stars").getAttribute("aria-checked")).toBe("true");
    expect(page().textContent).toContain("Changed 2 Saves.");

    await act(async () => inPanel("Clear Rating").click());
    await settle();
    expect(calls).toContain(
      'many {"kind":"rating","ids":["save-1","save-2"],"rating":0}',
    );
    expect(stored.map((save) => save.rating)).toEqual([null, null, null]);
    expect(star("4 Stars").getAttribute("aria-checked")).toBe("false");

    await click("Salt marsh", { metaKey: true });
    expect(page().textContent).not.toContain("Changed 2 Saves.");
  });

  it("reads the server again when an edit to several Saves is refused", async () => {
    const { api, reads, stored } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await click("Harbour lights");
    await click("Granite steps", { metaKey: true });

    /** Another client renames a Save; the refusal makes the window catch up. */
    const [first] = stored;
    if (first) first.title = "Harbour at dusk";
    const before = reads.list;
    await act(async () => star("1 Star").click());
    await settle();
    expect(page().textContent).toContain("The server refused that rating.");
    expect(reads.list).toBeGreaterThan(before);
    expect(titles().join()).toContain("Harbour at dusk");
    expect(panel()?.textContent).toContain("2 Saves Selected");
  });
});
