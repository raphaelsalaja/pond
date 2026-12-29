import type { ApiSave } from "@pond/schema/api";
import type {
  RemoteFolder,
  RemoteTag,
  RemoteTagGroup,
  RemoteLibraryApi,
  RemoteServer,
} from "@shared/remote-library-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RemoteLibraryWindow } from "./";

const SERVER: RemoteServer = {
  address: "http://100.64.0.2:41620",
  libraryName: "Studio",
  libraryId: "lib-1",
  version: "1.4.0",
  saveCount: 1,
};

function remoteSave(id: string, title: string, url: string): ApiSave {
  return {
    id,
    libraryId: "lib-1",
    source: "web",
    url,
    title,
    description: null,
    author: null,
    siteName: null,
    tags: [],
    folderIds: [],
    note: "Seen on the server",
    rating: null,
    favorite: false,
    kind: "link",
    status: "complete",
    savedAt: 1_700_000_000_000,
    publishedAt: null,
    deletedAt: null,
    media: { files: 0, width: null, height: null, duration: null, bytes: null },
    thumbnail: false,
    text: { caption: false, ocr: true, transcript: false },
  };
}

interface FakeView {
  id: string;
  name: string;
  from: { kind: "folder"; id: string } | { kind: "tag"; name: string };
}

/** Stands in for the preload bridge, with a server holding one Save. */
function fakeApi() {
  const stored = [
    remoteSave("save-1", "Harbour lights", "https://example.com/harbour"),
  ];
  const trash: Array<ApiSave> = [];
  const calls: Array<string> = [];
  const tagList: Array<RemoteTag> = [
    { name: "coastal", count: 3, starred: false },
    { name: "seaside", count: 1, starred: false },
  ];
  const groupList: Array<RemoteTagGroup> = [];
  const viewList: Array<FakeView> = [];
  const folderList: Array<RemoteFolder> = [
    { id: "folder-1", name: "Coast", parentId: null, color: null, count: 0 },
  ];
  const held = { until: Promise.resolve() };
  const heldList = { until: Promise.resolve() };
  /** Holds the next read of the folders only; later reads answer at once. */
  const heldFolders = { until: Promise.resolve() };
  const reads = { list: 0, folders: 0 };
  let connected = false;
  const api: RemoteLibraryApi = {
    state: async () =>
      connected
        ? { status: "connected", server: SERVER }
        : { status: "disconnected" },
    async connect({ address, token }) {
      calls.push(`connect ${address} ${token}`);
      if (token !== "secret") {
        return { ok: false, error: "The server didn't accept that token." };
      }
      connected = true;
      return { ok: true, server: SERVER };
    },
    async disconnect() {
      connected = false;
    },
    async list() {
      reads.list += 1;
      /** The server answers with what it held when asked, however late the answer arrives. */
      const saves = stored.map((save) => ({ ...save, tags: [...save.tags] }));
      await heldList.until;
      return { ok: true, saves, hasMore: false };
    },
    search: async (query) => ({
      ok: true,
      saves: stored.filter((save) =>
        save.title?.toLowerCase().includes(query.toLowerCase()),
      ),
      hasMore: false,
    }),
    async browse(scope) {
      calls.push(`browse ${JSON.stringify(scope)}`);
      const from =
        scope.kind === "view"
          ? viewList.find((view) => view.id === scope.id)?.from
          : scope;
      if (!from) return { ok: false, error: "That Smart Folder is gone." };
      return {
        ok: true,
        saves: stored.filter((save) =>
          from.kind === "folder"
            ? save.folderIds.includes(from.id)
            : save.tags.includes(from.name),
        ),
        hasMore: false,
      };
    },
    views: async () => ({
      ok: true,
      views: viewList.map((view) => ({ id: view.id, name: view.name })),
    }),
    thumbnail: async () => null,
    text: async (id) => ({
      ok: true,
      text: {
        id,
        title: null,
        description: "",
        note: "",
        caption: "",
        ocr: "Text read from the image",
        transcript: "",
      },
    }),
    async save(url) {
      calls.push(`save ${url}`);
      stored.unshift(remoteSave("save-2", "Granite steps", url));
      return { ok: true, id: "save-2", created: true };
    },
    async editTags({ id, add = [], remove = [] }) {
      calls.push(`tags ${id} +${add.join(",")} -${remove.join(",")}`);
      const save = stored.find((entry) => entry.id === id);
      if (!save) return { ok: false, error: "No Save has that id." };
      if (add.includes("broken")) throw new Error("IPC rejected");
      if (add.includes("unread")) return { ok: true, save: null };
      if (add.includes("refused")) {
        return { ok: false, error: "The server didn't accept that token." };
      }
      save.tags = [
        ...save.tags.filter((tag) => !remove.includes(tag)),
        ...add.filter((tag) => !save.tags.includes(tag)),
      ];
      return { ok: true, save: { ...save } };
    },
    async editMany(input) {
      calls.push(`many ${JSON.stringify(input)}`);
      if (input.kind === "rating" && input.rating === 1) {
        return { ok: false, error: "The server refused that rating." };
      }
      const pool = input.kind === "restore" ? trash : stored;
      const changed = pool.filter((save) => input.ids.includes(save.id));
      for (const save of changed) {
        if (input.kind === "tags") {
          save.tags = [...new Set([...save.tags, ...(input.add ?? [])])];
        }
        if (input.kind === "rating") save.rating = input.rating || null;
        if (input.kind === "favorite") save.favorite = input.favorite;
        if (input.kind === "folders") {
          save.folderIds = [
            ...new Set([...save.folderIds, ...(input.add ?? [])]),
          ];
        }
        if (input.kind === "trash") {
          stored.splice(stored.indexOf(save), 1);
          trash.push(save);
        }
        if (input.kind === "restore") {
          trash.splice(trash.indexOf(save), 1);
          stored.push(save);
        }
      }
      return { ok: true, changed: changed.length };
    },
    async edit(input) {
      calls.push(JSON.stringify(input));
      await held.until;
      if (input.kind === "rating" && input.rating === 1) {
        throw new Error("IPC rejected");
      }
      if (input.kind === "rating" && input.rating === 2) {
        return { ok: true, save: null };
      }
      const save = [...stored, ...trash].find((entry) => entry.id === input.id);
      if (!save) return { ok: false, error: "No Save has that id." };
      if (input.kind === "rating") save.rating = input.rating || null;
      if (input.kind === "favorite") save.favorite = input.favorite;
      if (input.kind === "note") save.note = input.note;
      if (input.kind === "folders") {
        save.folderIds = [
          ...save.folderIds.filter((id) => !input.remove?.includes(id)),
          ...(input.add ?? []),
        ];
      }
      if (input.kind === "trash") {
        stored.splice(stored.indexOf(save), 1);
        trash.push(save);
        save.deletedAt = 1_700_000_100_000;
      }
      if (input.kind === "restore") {
        trash.splice(trash.indexOf(save), 1);
        stored.push(save);
        save.deletedAt = null;
      }
      return { ok: true, save: { ...save } };
    },
    async createFolder(name) {
      calls.push(`createFolder:${name}`);
      if (name === "Refused") {
        return { ok: false, error: "This server can't create folders." };
      }
      const folder: RemoteFolder = {
        id: "folder-new",
        name,
        parentId: null,
        color: null,
        count: 0,
      };
      folderList.push(folder);
      return { ok: true, folder: { ...folder } };
    },
    async folders() {
      reads.folders += 1;
      /** The server answers with what it held when asked, however late the answer arrives. */
      const folders = folderList.map((folder) => ({ ...folder }));
      const wait = heldFolders.until;
      heldFolders.until = Promise.resolve();
      await wait;
      return { ok: true, folders };
    },
    tags: async () => ({
      ok: true,
      tags: tagList.map((tag) => ({ ...tag })),
      groups: groupList.map((group) => ({
        name: group.name,
        tagNames: [...group.tagNames],
      })),
    }),
    async organize(input) {
      calls.push(JSON.stringify(input));
      if (input.kind === "view.create") {
        viewList.push({
          id: `view-${viewList.length + 1}`,
          name: input.name,
          from: input.from,
        });
      }
      if (input.kind === "view.rename") {
        const view = viewList.find((entry) => entry.id === input.id);
        if (view) view.name = input.name;
      }
      if (input.kind === "view.delete") {
        viewList.splice(
          viewList.findIndex((entry) => entry.id === input.id),
          1,
        );
      }
      if (input.kind === "tag.rename") {
        const tag = tagList.find((entry) => entry.name === input.from);
        if (tag) tag.name = input.to;
      }
      if (input.kind === "tag.merge") {
        if (!tagList.some((entry) => entry.name === input.to)) {
          return { ok: false, error: "No tag has that name." };
        }
        for (const name of input.from) {
          tagList.splice(
            tagList.findIndex((entry) => entry.name === name),
            1,
          );
        }
      }
      if (input.kind === "tag.delete") {
        tagList.splice(
          tagList.findIndex((entry) => entry.name === input.name),
          1,
        );
      }
      if (input.kind === "group.create") {
        groupList.push({ name: input.name, tagNames: [] });
      }
      if (input.kind === "group.add") {
        const group = groupList.find((entry) => entry.name === input.group);
        if (!group) return { ok: false, error: "Tag group not found." };
        group.tagNames.push(input.tag);
      }
      if (input.kind === "group.remove") {
        const group = groupList.find((entry) => entry.name === input.group);
        group?.tagNames.splice(group.tagNames.indexOf(input.tag), 1);
      }
      if (input.kind === "group.rename") {
        const group = groupList.find((entry) => entry.name === input.from);
        if (group) group.name = input.to;
      }
      if (input.kind === "group.delete") {
        groupList.splice(
          groupList.findIndex((entry) => entry.name === input.name),
          1,
        );
      }
      if (input.kind === "folder.create") {
        if (input.name === "Refused") {
          return { ok: false, error: "The server refused that name." };
        }
        folderList.push({
          id: `folder-${folderList.length + 1}`,
          name: input.name,
          parentId: input.parentId,
          color: null,
          count: 0,
        });
      }
      if (input.kind === "folder.rename") {
        const folder = folderList.find((entry) => entry.id === input.id);
        if (folder) folder.name = input.name;
      }
      if (input.kind === "folder.delete") {
        if (!folderList.some((entry) => entry.id === input.id)) {
          return { ok: false, error: "Folder not found." };
        }
        /** The server removes the subfolders with it. */
        const gone = new Set([input.id]);
        for (let found = true; found;) {
          found = false;
          for (const entry of folderList) {
            if (
              entry.parentId &&
              gone.has(entry.parentId) &&
              !gone.has(entry.id)
            ) {
              gone.add(entry.id);
              found = true;
            }
          }
        }
        for (const id of gone) {
          folderList.splice(
            folderList.findIndex((entry) => entry.id === id),
            1,
          );
        }
      }
      return { ok: true };
    },
    openUrl: async () => {},
  };
  /** Holds every edit on the server until `release` is called, as a slow network would. */
  const hold = () => {
    const gate = Promise.withResolvers<void>();
    held.until = gate.promise;
    return gate.resolve;
  };
  const holdList = () => {
    const gate = Promise.withResolvers<void>();
    heldList.until = gate.promise;
    return gate.resolve;
  };
  const holdFolders = () => {
    const gate = Promise.withResolvers<void>();
    heldFolders.until = gate.promise;
    return gate.resolve;
  };
  return { api, calls, hold, holdList, holdFolders, reads, stored };
}

let container: HTMLDivElement;
let root: Root;

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function field(label: string): HTMLInputElement {
  const byLabel = [...container.querySelectorAll("label")].find(
    (element) => element.textContent?.trim() === label,
  );
  const input = byLabel?.htmlFor
    ? container.querySelector<HTMLInputElement>(`[id="${byLabel.htmlFor}"]`)
    : container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`No field labelled ${label}`);
  return input;
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(input: HTMLInputElement) {
  await act(async () => {
    input.form?.requestSubmit();
  });
  await settle();
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((element) =>
    element.textContent?.includes(name),
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

/** A folder's chip in Save Details, as distinct from its row in the sidebar. */
function chip(name: string): HTMLButtonElement {
  const found = [
    ...container.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Save Details"] button',
    ),
  ].find((element) => element.textContent?.includes(name));
  if (!found) throw new Error(`No chip ${name}`);
  return found;
}

function dialogButton(name: string): HTMLButtonElement {
  const found = [
    ...document.body.querySelectorAll<HTMLButtonElement>(
      '[role="dialog"] button, [role="alertdialog"] button',
    ),
  ].find((element) => element.textContent?.trim() === name);
  if (!found) throw new Error(`No dialog button ${name}`);
  return found;
}

/** Opens a row's menu and picks an item from it. */
async function choose(trigger: string, item: string) {
  const opener = document.body.querySelector<HTMLButtonElement>(
    `button[aria-label="${trigger}"]`,
  );
  if (!opener) throw new Error(`No button ${trigger}`);
  await act(async () => opener.click());
  await settle();
  const entry = [
    ...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((element) => element.textContent?.trim() === item);
  if (!entry) throw new Error(`No menu item ${item}`);
  await act(async () => entry.click());
  await settle();
}

/** Types into the open prompt and confirms it. */
async function answer(value: string, confirm: string) {
  const input = document.body.querySelector<HTMLInputElement>(
    '[role="dialog"] input',
  );
  if (!input) throw new Error("No prompt is open");
  await type(input, value);
  await act(async () => dialogButton(confirm).click());
  await settle();
  await settle();
}

/** The Folders sidebar's rows, each as its name followed by its count. */
function folderRows() {
  return [...container.querySelectorAll('nav[aria-label="Folders"] li')].map(
    (row) => row.textContent,
  );
}

/** A sidebar section's rows, each as its name followed by its count. */
function sidebarRows(section: string) {
  return [...container.querySelectorAll(`nav[aria-label="${section}"] li`)].map(
    (row) => row.textContent,
  );
}

async function connect() {
  act(() => root.render(<RemoteLibraryWindow />));
  await settle();
  await type(field("Address"), "100.64.0.2");
  await type(field("Token"), "secret");
  await submit(field("Token"));
}

function details(): HTMLElement | null {
  return container.querySelector<HTMLElement>('[aria-label="Save Details"]');
}

function tagNames(): Array<string> {
  const details = container.querySelector('[aria-label="Save Details"]');
  return [
    ...(details?.querySelectorAll('button[aria-label^="Remove tag "]') ?? []),
  ].map((element) =>
    (element.getAttribute("aria-label") ?? "").slice("Remove tag ".length),
  );
}

describe("Remote Library window", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete window.pondRemoteLibrary;
  });

  it("connects with an address and token, then browses and saves to the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    act(() => root.render(<RemoteLibraryWindow />));
    await settle();
    expect(container.textContent).toContain("Connect to Server");

    await type(field("Address"), "100.64.0.2");
    await type(field("Token"), "wrong");
    await submit(field("Token"));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "The server didn't accept that token.",
    );

    await type(field("Token"), "secret");
    await submit(field("Token"));
    expect(calls).toContain("connect 100.64.0.2 secret");
    expect(container.querySelector("h1")?.textContent).toBe("Studio");
    expect(container.textContent).toContain("Harbour lights");

    await act(async () => button("Harbour lights").click());
    await settle();
    const details = container.querySelector('[aria-label="Save Details"]');
    expect(details?.textContent).toContain("Seen on the server");
    expect(details?.textContent).toContain("Text read from the image");

    await type(field("Link to Save"), "example.com/steps");
    await submit(field("Link to Save"));
    expect(calls).toContain("save example.com/steps");
    expect(container.textContent).toContain(
      "Saved. The server is fetching it now.",
    );
    expect(container.textContent).toContain("Granite steps");

    await act(async () => button("Disconnect").click());
    await settle();
    expect(container.textContent).toContain("Connect to Server");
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
      container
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
      container.querySelector('[aria-label="Save Details"] [role="alert"]')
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
    expect(container.querySelector('[aria-label="Save Details"]')).toBeNull();
    expect(container.querySelector('ul[aria-label="Saves"]')).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Moved to Trash on the server.",
    );

    await act(async () => button("Undo").click());
    await settle();
    expect(calls).toContain('{"kind":"restore","id":"save-1"}');
    expect(
      container.querySelector('ul[aria-label="Saves"]')?.textContent,
    ).toContain("Harbour lights");
    expect(
      container.querySelector('[aria-label="Save Details"]'),
    ).not.toBeNull();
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
    const star = (count: number) =>
      details()?.querySelector<HTMLElement>(
        `[role="radio"][aria-label="${count} ${count === 1 ? "Star" : "Stars"}"]`,
      );

    await act(async () => star(1)?.click());
    await settle();
    expect(details()?.querySelector('[role="alert"]')?.textContent).toBe(
      "Pond couldn't send that change. Try again.",
    );
    expect(button("Move to Trash").disabled).toBe(false);
    expect(button("Favorite").disabled).toBe(false);

    await act(async () => star(2)?.click());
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
    const star = (count: number) =>
      details()?.querySelector<HTMLElement>(
        `[role="radio"][aria-label="${count} Stars"]`,
      );
    const note = details()?.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Note"]',
    );
    if (!note) throw new Error("No Note field");

    const release = hold();
    await act(async () => star(3)?.click());
    await settle();
    await act(async () => star(5)?.click());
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
      container.querySelector('ul[aria-label="Saves"]')?.textContent,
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
    expect(container.textContent).toContain("No Saves Yet");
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
      container.querySelectorAll('nav[aria-label="Folders"] li'),
    ).toHaveLength(1);
  });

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

    /** A refused merge keeps its dialog open with the server's reason. */
    await choose("Actions for tag shore", "Merge Into");
    await answer("no-such-tag", "Merge");
    expect(document.body.textContent).toContain("No tag has that name.");
    await act(async () => dialogButton("Cancel").click());
    await settle();

    await choose("Actions for tag shore", "Merge Into");
    await answer("coastal", "Merge");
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

  it("shows the Saves in a folder, a tag or a Smart Folder, and manages Smart Folders", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    await connect();
    const titles = () =>
      [...container.querySelectorAll('ul[aria-label="Saves"] li')].map(
        (card) => card.textContent,
      );
    const open = async (section: string, name: string) => {
      const row = [
        ...container.querySelectorAll<HTMLButtonElement>(
          `nav[aria-label="${section}"] button[aria-pressed]`,
        ),
      ].find((element) => element.textContent === name);
      if (!row) throw new Error(`No ${name} in ${section}`);
      await act(async () => row.click());
      await settle();
      return row;
    };
    expect(titles().join()).toContain("Harbour lights");

    /** The Save is in no folder, so the folder shows none and says so. */
    const coast = await open("Folders", "Coast");
    expect(calls).toContain('browse {"kind":"folder","id":"folder-1"}');
    expect(coast.getAttribute("aria-pressed")).toBe("true");
    expect(titles()).toEqual([]);
    expect(container.textContent).toContain("No Saves Here");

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

  it("edits several selected Saves at once and brings them back from Trash together", async () => {
    const { api, calls, stored } = fakeApi();
    stored.push(
      remoteSave("save-2", "Granite steps", "https://example.com/steps"),
      remoteSave("save-3", "Salt marsh", "https://example.com/marsh"),
    );
    window.pondRemoteLibrary = api;
    await connect();
    const card = (title: string) => {
      const found = [
        ...container.querySelectorAll<HTMLButtonElement>(
          'ul[aria-label="Saves"] button',
        ),
      ].find((element) => element.textContent?.includes(title));
      if (!found) throw new Error(`No card ${title}`);
      return found;
    };
    const click = async (title: string, modifier: MouseEventInit) => {
      await act(async () => {
        card(title).dispatchEvent(
          new MouseEvent("click", { bubbles: true, ...modifier }),
        );
      });
      await settle();
    };
    const panel = () =>
      container.querySelector<HTMLElement>('[aria-label="Selected Saves"]');
    const inPanel = (name: string) => {
      const found = [
        ...(panel()?.querySelectorAll<HTMLButtonElement>("button") ?? []),
      ].find((element) => element.textContent?.trim() === name);
      if (!found) throw new Error(`No ${name} in the selection`);
      return found;
    };

    /** One Save shows its details; Shift extends to a range and Command takes one back out. */
    await click("Harbour lights", {});
    expect(panel()).toBeNull();
    await click("Salt marsh", { shiftKey: true });
    expect(panel()?.textContent).toContain("3 Saves Selected");
    expect(container.querySelector('[aria-label="Save Details"]')).toBeNull();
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
    expect(panel()?.textContent).toContain("Changed 2 Saves.");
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
    expect(panel()?.textContent).toContain("The server refused that rating.");
    expect(panel()?.textContent).toContain("2 Saves Selected");

    await act(async () => inPanel("Move to Trash").click());
    await settle();
    expect(calls).toContain('many {"kind":"trash","ids":["save-1","save-3"]}');
    expect(panel()).toBeNull();
    expect(container.textContent).toContain(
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
});
