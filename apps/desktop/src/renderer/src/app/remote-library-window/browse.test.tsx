import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mount,
  unmount,
  answer,
  button,
  choose,
  comeForward,
  connect,
  details,
  dialogButton,
  fakeApi,
  open,
  page,
  settle,
  sidebarRow,
  sidebarRows,
  titles,
} from "./test/harness";

describe("Remote Library window lists", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("shows the Saves in a folder, a tag or a Smart Folder, and manages Smart Folders", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    expect(titles().join()).toContain("Harbour lights");

    /** The Save is in no folder, so the folder shows none and says so. */
    const coast = await open("Folders", "Coast");
    expect(calls).toContain('browse {"kind":"folder","id":"folder-1"}');
    expect(coast.getAttribute("aria-pressed")).toBe("true");
    expect(titles()).toEqual([]);
    expect(page().textContent).toContain("No Saves Here");

    await act(async () => button("All Saves").click());
    await settle();
    expect(titles().join()).toContain("Harbour lights");

    await choose("Actions for Coast", "New Smart Folder");
    await answer("Picks", "Create");
    expect(calls).toContain(
      '{"kind":"view.create","name":"Picks","from":{"kind":"folder","id":"folder-1"}}',
    );
    expect(sidebarRows("Smart Folders")).toEqual(["Picks"]);

    await open("Smart Folders", "Picks");
    expect(calls).toContain('browse {"kind":"view","id":"view-1"}');
    expect(titles()).toEqual([]);

    await choose("Actions for Smart Folder Picks", "Rename");
    await answer("Best", "Rename");
    expect(sidebarRows("Smart Folders")).toEqual(["Best"]);
    expect(titles()).toEqual([]);

    /** Removing asks first and sends nothing on Cancel. */
    await choose("Actions for Smart Folder Best", "Remove Smart Folder");
    expect(document.body.textContent).toContain(
      "Its Saves stay in the Library.",
    );
    await act(async () => dialogButton("Cancel").click());
    await settle();
    expect(calls.some((call) => call.includes("view.delete"))).toBe(false);

    /** The list can't stay on a Smart Folder that is gone, so it shows every Save again. */
    await choose("Actions for Smart Folder Best", "Remove Smart Folder");
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(calls).toContain('{"kind":"view.delete","id":"view-1"}');
    expect(sidebarRows("Smart Folders")).toEqual([]);
    expect(titles().join()).toContain("Harbour lights");

    await open("Tags", "coastal");
    expect(calls).toContain('browse {"kind":"tag","name":"coastal"}');
    expect(titles()).toEqual([]);
  });

  it("keeps the folder clicked last when an earlier answer arrives late", async () => {
    const { api, holdBrowse, stored } = fakeApi();
    const [save] = stored;
    if (!save) throw new Error("No Save on the server");
    save.tags = ["coastal"];
    window.pondRemoteLibrary = api;
    await connect();

    /** The tag's Saves are asked for and the answer is slow; then an empty folder is clicked. */
    const release = holdBrowse();
    await act(async () => sidebarRow("Tags", "coastal").click());
    await open("Folders", "Coast");
    expect(titles()).toEqual([]);
    expect(sidebarRow("Folders", "Coast").getAttribute("aria-pressed")).toBe(
      "true",
    );

    await act(async () => release());
    await settle();
    expect(titles()).toEqual([]);
    expect(sidebarRow("Folders", "Coast").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(sidebarRow("Tags", "coastal").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("rereads a filtered list when the window comes forward", async () => {
    const { api, stored } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await open("Folders", "Coast");
    expect(titles()).toEqual([]);

    /** Another client files the Save in the folder. */
    const [save] = stored;
    if (!save) throw new Error("No Save on the server");
    save.folderIds = ["folder-1"];
    await comeForward();
    expect(titles().join()).toContain("Harbour lights");
    expect(sidebarRow("Folders", "Coast").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("sends the note being typed when its Save leaves the filter", async () => {
    const { api, calls, stored } = fakeApi();
    const [save] = stored;
    if (!save) throw new Error("No Save on the server");
    save.tags = ["coastal"];
    window.pondRemoteLibrary = api;
    await connect();
    await open("Tags", "coastal");
    await act(async () => button("Harbour lights").click());
    await settle();
    const note = details()?.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Note"]',
    );
    if (!note) throw new Error("No Note field");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(note, "Half a thought");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });

    /** Another client takes the tag off; the Save leaves the list and its panel goes, with no blur. */
    save.tags = [];
    await comeForward();
    expect(details()).toBeNull();
    expect(calls).toContain(
      '{"kind":"note","id":"save-1","note":"Half a thought"}',
    );
    expect(save.note).toBe("Half a thought");
  });

  it("goes back to every Save when the folder shown, one above it, or the tag shown is removed", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await choose("Actions for Coast", "New Subfolder");
    await answer("Tide Pools", "Create");
    await open("Folders", "Tide Pools");
    expect(titles()).toEqual([]);

    /** Removing the parent removes the subfolder shown. */
    await choose("Actions for Coast", "Remove Folder");
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(titles().join()).toContain("Harbour lights");
    expect(button("All Saves").getAttribute("aria-pressed")).toBe("true");

    await open("Tags", "seaside");
    expect(titles()).toEqual([]);
    await choose("Actions for tag seaside", "Remove Tag");
    await act(async () => dialogButton("Remove").click());
    await settle();
    expect(titles().join()).toContain("Harbour lights");
    expect(button("All Saves").getAttribute("aria-pressed")).toBe("true");
  });

  it("goes back to every Save and says why when what is shown was removed elsewhere", async () => {
    const { api } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    await open("Folders", "Coast");
    expect(titles()).toEqual([]);

    /** Another client removes the folder. */
    await api.organize({ kind: "folder.delete", id: "folder-1" });
    await comeForward();
    expect(page().textContent).toContain(
      "That folder is no longer on the server. Showing all Saves.",
    );
    expect(titles().join()).toContain("Harbour lights");
    expect(button("All Saves").getAttribute("aria-pressed")).toBe("true");
  });

  it("tries the folder that failed again, not the list before it", async () => {
    const { api, calls, failBrowse, stored } = fakeApi();
    const [save] = stored;
    if (!save) throw new Error("No Save on the server");
    save.folderIds = ["folder-1"];
    window.pondRemoteLibrary = api;
    await connect();

    failBrowse();
    await open("Folders", "Coast");
    expect(page().textContent).toContain("The server didn't answer.");
    const before = calls.filter((call) => call.startsWith("browse")).length;

    await act(async () => button("Try Again").click());
    await settle();
    expect(calls.filter((call) => call.startsWith("browse"))).toHaveLength(
      before + 1,
    );
    expect(page().textContent).not.toContain("The server didn't answer.");
    expect(sidebarRow("Folders", "Coast").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(titles().join()).toContain("Harbour lights");
  });
});
