import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mount,
  show,
  unmount,
  answer,
  button,
  chip,
  choose,
  connect,
  details,
  detailStar,
  dialogButton,
  fakeApi,
  field,
  folderRows,
  page,
  settle,
  submit,
  tagNames,
  type,
} from "./test/harness";

describe("Remote Library window", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("connects with an address and token, then browses and saves to the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await show();
    expect(page().textContent).toContain("Connect to Server");

    await type(field("Address"), "100.64.0.2");
    await type(field("Token"), "wrong");
    await submit(field("Token"));
    expect(page().querySelector('[role="alert"]')?.textContent).toBe(
      "The server didn't accept that token.",
    );

    await type(field("Token"), "secret");
    await submit(field("Token"));
    expect(calls).toContain("connect 100.64.0.2 secret");
    expect(page().querySelector("h1")?.textContent).toBe("Studio");
    expect(page().textContent).toContain("Harbour lights");

    await act(async () => button("Harbour lights").click());
    await settle();
    const details = page().querySelector('[aria-label="Save Details"]');
    expect(details?.textContent).toContain("Seen on the server");
    expect(details?.textContent).toContain("Text read from the image");

    await type(field("Link to Save"), "example.com/steps");
    await submit(field("Link to Save"));
    expect(calls).toContain("save example.com/steps");
    expect(page().textContent).toContain(
      "Saved. The server is fetching it now.",
    );
    expect(page().textContent).toContain("Granite steps");

    await act(async () => button("Disconnect").click());
    await settle();
    expect(page().textContent).toContain("Connect to Server");
  });

  it("adds and removes a Save's tags on the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();
    expect(tagNames()).toEqual([]);

    await type(field("Add Tag"), " coast, night ,coast");
    await submit(field("Add Tag"));
    expect(calls).toContain("tags save-1 +coast,night -");
    expect(tagNames()).toEqual(["coast", "night"]);
    expect(field("Add Tag").value).toBe("");

    await act(async () =>
      page()
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Remove tag coast"]',
        )
        ?.click(),
    );
    await settle();
    expect(calls).toContain("tags save-1 + -coast");
    expect(tagNames()).toEqual(["night"]);
  });

  it("keeps what was typed and says why when the server refuses a tag", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await type(field("Add Tag"), "refused");
    await submit(field("Add Tag"));
    expect(tagNames()).toEqual([]);
    expect(field("Add Tag").value).toBe("refused");
    expect(
      page().querySelector('[aria-label="Save Details"] [role="alert"]')
        ?.textContent,
    ).toBe("The server didn't accept that token.");
  });

  it("rates, favorites, files and annotates a Save on the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await act(async () =>
      details()
        ?.querySelector<HTMLElement>('[role="radio"][aria-label="4 Stars"]')
        ?.click(),
    );
    await settle();
    expect(calls).toContain('{"kind":"rating","id":"save-1","rating":4}');
    expect(
      details()?.querySelectorAll('[role="radio"][data-filled]'),
    ).toHaveLength(4);

    await act(async () => button("Favorite").click());
    await settle();
    expect(calls).toContain(
      '{"kind":"favorite","id":"save-1","favorite":true}',
    );
    expect(button("Favorite").getAttribute("aria-pressed")).toBe("true");

    expect(chip("Coast").getAttribute("aria-pressed")).toBe("false");
    await act(async () => chip("Coast").click());
    await settle();
    expect(calls).toContain(
      '{"kind":"folders","id":"save-1","add":["folder-1"],"remove":[]}',
    );
    expect(chip("Coast").getAttribute("aria-pressed")).toBe("true");

    const note = details()?.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Note"]',
    );
    if (!note) throw new Error("No Note field");
    expect(note.value).toBe("Seen on the server");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(note, "Use for the cover");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      note.focus();
      note.blur();
    });
    await settle();
    expect(calls).toContain(
      '{"kind":"note","id":"save-1","note":"Use for the cover"}',
    );
  });

  it("moves a Save to the server's Trash and brings it back with Undo", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await act(async () => button("Move to Trash").click());
    await settle();
    expect(calls).toContain('{"kind":"trash","id":"save-1"}');
    expect(page().querySelector('[aria-label="Save Details"]')).toBeNull();
    expect(page().querySelector('ul[aria-label="Saves"]')).toBeNull();
    expect(page().querySelector('[role="status"]')?.textContent).toContain(
      "Moved to Trash on the server.",
    );

    await act(async () => button("Undo").click());
    await settle();
    expect(calls).toContain('many {"kind":"restore","ids":["save-1"]}');
    expect(
      page().querySelector('ul[aria-label="Saves"]')?.textContent,
    ).toContain("Harbour lights");
    expect(page().querySelector('[aria-label="Save Details"]')).not.toBeNull();
  });

  it("frees the tag controls and says so when the request itself fails", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await type(field("Add Tag"), "broken");
    await submit(field("Add Tag"));
    expect(field("Add Tag").disabled).toBe(false);
    expect(details()?.querySelector('[role="alert"]')?.textContent).toBe(
      "Pond couldn't send that change. Try again.",
    );

    await type(field("Add Tag"), "coast");
    await submit(field("Add Tag"));
    expect(tagNames()).toEqual(["coast"]);
  });

  it("shows an applied tag when the server can't be read back, and says the view may be out of date", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await type(field("Add Tag"), "unread");
    await submit(field("Add Tag"));
    expect(tagNames()).toEqual(["unread"]);
    expect(details()?.querySelector('[role="alert"]')).toBeNull();
    expect(details()?.querySelector('[role="status"]')?.textContent).toContain(
      "Saved on the server.",
    );
  });

  it("frees the organizing controls when a request fails, and shows an applied edit that can't be read back", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await act(async () => detailStar(1)?.click());
    await settle();
    expect(details()?.querySelector('[role="alert"]')?.textContent).toBe(
      "Pond couldn't send that change. Try again.",
    );
    expect(button("Move to Trash").disabled).toBe(false);
    expect(button("Favorite").disabled).toBe(false);

    await act(async () => detailStar(2)?.click());
    await settle();
    expect(details()?.querySelector('[role="alert"]')).toBeNull();
    expect(
      details()?.querySelectorAll('[role="radio"][data-filled]'),
    ).toHaveLength(2);
    expect(details()?.querySelector('[role="status"]')?.textContent).toContain(
      "Saved on the server.",
    );
  });

  it("sends a note and a rating made while another edit is still on its way", async () => {
    const { api, calls, hold } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();
    const note = details()?.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Note"]',
    );
    if (!note) throw new Error("No Note field");

    const release = hold();
    await act(async () => detailStar(3)?.click());
    await settle();
    await act(async () => detailStar(5)?.click());
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(note, "Use for the cover");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      note.focus();
      note.blur();
    });
    await settle();
    expect(calls.filter((call) => call.includes('"kind"'))).toEqual([
      '{"kind":"rating","id":"save-1","rating":3}',
    ]);

    await act(async () => release());
    await settle();
    await settle();
    expect(calls.filter((call) => call.includes('"kind"'))).toEqual([
      '{"kind":"rating","id":"save-1","rating":3}',
      '{"kind":"rating","id":"save-1","rating":5}',
      '{"kind":"note","id":"save-1","note":"Use for the cover"}',
    ]);
    expect(
      details()?.querySelectorAll('[role="radio"][data-filled]'),
    ).toHaveLength(5);
    expect(button("Move to Trash").disabled).toBe(false);
  });

  it("shows changes made elsewhere when the window comes forward", async () => {
    const { api, stored } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();
    expect(tagNames()).toEqual([]);

    const [save] = stored;
    if (!save) throw new Error("No Save on the server");
    save.title = "Harbour at dusk";
    save.tags = ["coast"];
    save.note = "Changed on the server";
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await settle();

    expect(
      page().querySelector('ul[aria-label="Saves"]')?.textContent,
    ).toContain("Harbour at dusk");
    expect(tagNames()).toEqual(["coast"]);
    expect(
      details()?.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Note"]',
      )?.value,
    ).toBe("Changed on the server");

    stored.length = 0;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await settle();
    expect(details()).toBeNull();
    expect(page().textContent).toContain("No Saves Yet");
  });

  it("keeps an edit made here over an older answer from the server", async () => {
    const { api, holdList, stored } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    /** Something else changed on the server, so its answer differs from what is on screen. */
    const [save] = stored;
    if (!save) throw new Error("No Save on the server");
    save.rating = 2;
    const release = holdList();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await type(field("Add Tag"), "coast");
    await submit(field("Add Tag"));
    expect(tagNames()).toEqual(["coast"]);

    await act(async () => release());
    await settle();
    expect(tagNames()).toEqual(["coast"]);
  });

  it("files a Save in a new folder made on the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await type(field("New Folder"), " Quay ");
    await submit(field("New Folder"));
    await settle();
    expect(calls).toContain("createFolder:Quay");
    expect(calls).toContain(
      '{"kind":"folders","id":"save-1","add":["folder-new"],"remove":[]}',
    );
    expect(chip("Quay").getAttribute("aria-pressed")).toBe("true");
    expect(field("New Folder").value).toBe("");

    /** A name that already exists files the Save there without making a second folder. */
    await type(field("New Folder"), "coast");
    await submit(field("New Folder"));
    await settle();
    expect(calls).not.toContain("createFolder:coast");
    expect(chip("Coast").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the name when the server won't make the folder", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("Harbour lights").click());
    await settle();

    await type(field("New Folder"), "Refused");
    await submit(field("New Folder"));
    await settle();
    expect(details()?.querySelector('[role="alert"]')?.textContent).toBe(
      "This server can't create folders.",
    );
    expect(field("New Folder").value).toBe("Refused");
    expect(field("New Folder").disabled).toBe(false);
    expect(calls.filter((call) => call.includes('"kind":"folders"'))).toEqual(
      [],
    );
  });

  it("nests, renames and removes folders on the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    expect(folderRows()).toEqual(["Coast0"]);

    await choose("Actions for Coast", "New Subfolder");
    await answer("Tide Pools", "Create");
    expect(calls).toContain(
      '{"kind":"folder.create","name":"Tide Pools","parentId":"folder-1"}',
    );
    expect(folderRows()).toEqual(["Coast0", "Tide Pools0"]);

    await choose("Actions for Tide Pools", "Rename");
    await answer("Rock Pools", "Rename");
    expect(calls).toContain(
      '{"kind":"folder.rename","id":"folder-2","name":"Rock Pools"}',
    );
    expect(folderRows()).toEqual(["Coast0", "Rock Pools0"]);

    /** Removing asks first, the way the Library window does, and sends nothing on Cancel. */
    await choose("Actions for Rock Pools", "Remove Folder");
    expect(document.body.textContent).toContain('Remove "Rock Pools"');
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(calls.some((call) => call.includes("folder.delete"))).toBe(false);

    await choose("Actions for Rock Pools", "Remove Folder");
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(calls).toContain('{"kind":"folder.delete","id":"folder-2"}');
    expect(folderRows()).toEqual(["Coast0"]);
  });

  it("removes a folder with its subfolders, offers no Trash, and rereads the Saves", async () => {
    const { api, calls, reads } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await choose("Actions for Coast", "New Subfolder");
    await answer("Tide Pools", "Create");
    expect(folderRows()).toEqual(["Coast0", "Tide Pools0"]);

    await choose("Actions for Coast", "Remove Folder");
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("Its subfolders are removed too.");
    expect(dialog?.textContent).toContain("Saves stay in the Library");
    /** This window can't bring Saves back from Trash, so it doesn't offer to send them there. */
    expect(dialog?.textContent).not.toContain("Trash");
    expect(
      dialog?.querySelector('[role="checkbox"], input[type="checkbox"]'),
    ).toBeNull();

    const before = reads.list;
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(calls).toContain('{"kind":"folder.delete","id":"folder-1"}');
    expect(folderRows()).toEqual([]);
    expect(reads.list).toBeGreaterThan(before);
  });

  it("refuses a folder name over 200 characters and keeps it whole", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    const long = "a".repeat(201);
    await act(async () => button("New Folder").click());
    await settle();
    await answer(long, "Create");
    expect(document.body.textContent).toContain(
      "A name holds up to 200 characters.",
    );
    expect(
      document.body.querySelector<HTMLInputElement>('[role="dialog"] input')
        ?.value,
    ).toBe(long);
    await act(async () => dialogButton("Cancel").click());
    await settle();

    await choose("Actions for Coast", "Rename");
    await answer(long, "Rename");
    expect(document.body.textContent).toContain(
      "A name holds up to 200 characters.",
    );
    expect(calls.some((call) => call.includes('"kind":"folder.'))).toBe(false);
    expect(folderRows()).toEqual(["Coast0"]);
  });

  it("drops a folder read that was asked for before a change made here", async () => {
    const { api, holdFolders } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();

    /** A refresh asks for the folders and the answer is slow. */
    const release = holdFolders();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await choose("Actions for Coast", "Remove Folder");
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(folderRows()).toEqual([]);

    /** The slow answer still holds the folder; it must not bring it back. */
    await act(async () => release());
    await settle();
    expect(folderRows()).toEqual([]);
  });

  it("keeps the dialog open with the reason when the server refuses a folder", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("New Folder").click());
    await settle();
    await answer("Refused", "Create");
    expect(document.body.textContent).toContain(
      "The server refused that name.",
    );
    expect(
      page().querySelectorAll('nav[aria-label="Folders"] li'),
    ).toHaveLength(1);
  });
});
