import type { ApiSave } from "@pond/schema/api";
import type { Query } from "@pond/schema/filters/types";
import { normalizeLabelName } from "@pond/schema/label-name";
import type {
  RemoteFolder,
  RemoteTag,
  RemoteTagGroup,
  RemoteLibraryApi,
  RemoteScope,
  RemoteServer,
} from "@shared/remote-library-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { RemoteLibraryWindow } from "../";

const SERVER: RemoteServer = {
  address: "http://100.64.0.2:41620",
  libraryName: "Studio",
  libraryId: "lib-1",
  version: "1.4.0",
  saveCount: 1,
};

export function remoteSave(id: string, title: string, url: string): ApiSave {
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

export interface FakeView {
  id: string;
  name: string;
  from:
    | { kind: "folder"; id: string }
    | { kind: "tag"; name: string }
    | { kind: "rules"; query: Query };
  grouped?: boolean;
}

/** Stands in for the preload bridge, with a server holding one Save. */
export function fakeApi() {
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
  /** Kinds of change the server refuses once, the next time each is sent. */
  const refusing = new Set<string>();
  const folderList: Array<RemoteFolder> = [
    { id: "folder-1", name: "Coast", parentId: null, color: null, count: 0 },
  ];
  const held = { until: Promise.resolve() };
  const heldList = { until: Promise.resolve() };
  /** Holds the next read of the folders only; later reads answer at once. */
  const heldFolders = { until: Promise.resolve() };
  /** The Saves waiting for review in the server's Inbox. */
  const inbox = new Set<string>();
  /** Makes the next edit to several Saves go unanswered. */
  const many = { unreachable: false };
  /** Holds the next read of a folder, tag or Smart Folder, or makes it fail. */
  const browsing = { until: Promise.resolve(), fails: false };
  /** Holds the next tag edit's answer after the server applied it. */
  const heldTags = { until: Promise.resolve() };
  const reads = { list: 0, folders: 0, tags: 0 };
  let connected = false;
  /** Takes a tag off the list and off every Save, or puts another name in its place. */
  const retag = (from: string, to: string | null) => {
    const gone = tagList.findIndex((entry) => entry.name === from);
    if (gone === -1) return 0;
    tagList.splice(gone, 1);
    let changed = 0;
    for (const save of stored) {
      if (!save.tags.includes(from)) continue;
      changed += 1;
      save.tags = [
        ...new Set(
          save.tags.flatMap((tag) => (tag === from ? (to ? [to] : []) : [tag])),
        ),
      ];
    }
    return Math.max(changed, 1);
  };
  /**
   * What the server lists for a folder, a tag or a fixed list. Its fixed lists come from the
   * Library query, which leaves out Saves still being fetched, except in Trash.
   */
  /** Enough of the server's matching for these tests: finished Saves whose name contains every "Name contains" rule. */
  const matching = (query: Query): Array<ApiSave> =>
    stored.filter((save) =>
      query.rules.every(
        (rule) =>
          !("field" in rule) ||
          rule.field !== "title" ||
          (save.title ?? "")
            .toLowerCase()
            .includes(String(rule.value).toLowerCase()),
      ),
    );
  const listedIn = (
    from: Exclude<RemoteScope, { kind: "view" }>,
  ): Array<ApiSave> => {
    if (from.kind === "place" && from.place === "trash") {
      return trash.map((save) => ({
        ...save,
        deletedAt: save.deletedAt ?? 1_700_000_100_000,
      }));
    }
    return stored.flatMap((save) => {
      const listed =
        from.kind === "folder"
          ? save.folderIds.includes(from.id)
          : from.kind === "tag"
            ? save.tags.includes(from.name)
            : save.status === "complete" &&
              (from.place === "inbox"
                ? inbox.has(save.id)
                : from.place === "uncategorized"
                  ? save.folderIds.length === 0
                  : save.tags.length === 0);
      return listed ? [{ ...save }] : [];
    });
  };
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
      /** The server answers with what it held when asked, however late the answer arrives. */
      const saves = from
        ? from.kind === "rules"
          ? matching(from.query)
          : listedIn(from)
        : null;
      const refused = browsing.fails;
      browsing.fails = false;
      const wait = browsing.until;
      browsing.until = Promise.resolve();
      await wait;
      if (refused) return { ok: false, error: "The server didn't answer." };
      if (!saves) return { ok: false, error: "That Smart Folder is gone." };
      return { ok: true, saves, hasMore: false };
    },
    views: async () => ({
      ok: true,
      views: viewList.map((view) => ({
        id: view.id,
        name: view.name,
        query:
          view.from.kind === "rules"
            ? view.from.query
            : { combinator: "and" as const, rules: [] },
        grouped: view.grouped ?? false,
      })),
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
      for (const name of add) {
        if (!tagList.some((entry) => entry.name === name)) {
          tagList.push({ name, count: 1, starred: false });
        }
      }
      /** The server read the Save back at this moment, however late the answer arrives. */
      const read = { ...save, tags: [...save.tags] };
      const wait = heldTags.until;
      heldTags.until = Promise.resolve();
      await wait;
      return { ok: true, save: read };
    },
    async editMany(input) {
      calls.push(`many ${JSON.stringify(input)}`);
      if (many.unreachable) {
        many.unreachable = false;
        return { ok: false, error: "The server didn't answer." };
      }
      if (input.kind === "rating" && input.rating === 1) {
        return { ok: false, error: "The server refused that rating." };
      }
      /** Trash and restore move only the Saves on the other side, as the client does. */
      const moves = input.kind === "trash" || input.kind === "restore";
      const pool = input.kind === "restore" ? trash : stored;
      const changed = pool.filter((save) => input.ids.includes(save.id));
      const known = new Set([...stored, ...trash].map((save) => save.id));
      for (const save of changed) {
        if (input.kind === "tags") {
          save.tags = [...new Set([...save.tags, ...(input.add ?? [])])].filter(
            (tag) => !input.remove?.includes(tag),
          );
        }
        if (input.kind === "rating") save.rating = input.rating || null;
        if (input.kind === "favorite") save.favorite = input.favorite;
        if (input.kind === "folders") {
          save.folderIds = [
            ...new Set([...save.folderIds, ...(input.add ?? [])]),
          ].filter((id) => !input.remove?.includes(id));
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
      return {
        ok: true,
        changed: changed.length,
        ids: moves ? changed.map((save) => save.id) : [...input.ids],
        missing: moves ? input.ids.filter((id) => !known.has(id)).length : 0,
      };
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
      if (input.kind === "title") {
        if (input.title === "Refused") {
          return { ok: false, error: "The server refused that name." };
        }
        /** The server stores the name trimmed. */
        save.title = input.title.trim();
      }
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
    async tags() {
      reads.tags += 1;
      return {
        ok: true,
        tags: tagList.map((tag) => ({ ...tag })),
        groups: groupList.map((group) => ({
          name: group.name,
          tagNames: [...group.tagNames],
        })),
      };
    },
    async organize(input) {
      calls.push(JSON.stringify(input));
      if (refusing.delete(input.kind)) {
        return { ok: false, error: "The server didn't answer." };
      }
      if (input.kind === "view.create") {
        viewList.push({
          id: `view-${viewList.length + 1}`,
          name: input.name,
          from: input.from,
        });
      }
      if (input.kind === "view.update") {
        /** The main process refuses rules for a Smart Folder the server no longer has. */
        const view = viewList.find((entry) => entry.id === input.id);
        if (!view) {
          return {
            ok: false,
            error: "That Smart Folder is no longer on the server.",
          };
        }
        view.from = { kind: "rules", query: input.query };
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
        /** The main process refuses a rename onto another tag; the server stores the name stripped. */
        const to = normalizeLabelName(input.to);
        if (
          tagList.some(
            (entry) => entry.name !== input.from && entry.name === to,
          )
        ) {
          return {
            ok: false,
            error: "A tag with that name already exists. Merge them instead.",
          };
        }
        const tag = tagList.find((entry) => entry.name === input.from);
        if (!tag || tag.name === to) return { ok: true, affected: 0 };
        const { count } = tag;
        retag(input.from, to);
        tagList.push({ name: to, count, starred: false });
        return { ok: true, affected: count };
      }
      if (input.kind === "tag.merge") {
        /** The main process refuses these two before the server is asked. */
        if (input.from.includes(input.to)) {
          return { ok: false, error: "Choose a different tag to merge into." };
        }
        if (!tagList.some((entry) => entry.name === input.to)) {
          return {
            ok: false,
            error: "No tag has that name. Choose one from the list.",
          };
        }
        let affected = 0;
        for (const name of input.from) affected += retag(name, input.to);
        return { ok: true, affected };
      }
      if (input.kind === "tag.delete") {
        return { ok: true, affected: retag(input.name, null) };
      }
      if (input.kind === "tag.create") {
        /** The main process refuses a name a tag already has; the server stores the name stripped. */
        const name = normalizeLabelName(input.name);
        if (!name) return { ok: false, error: "Enter a tag name." };
        if (
          tagList.some(
            (entry) => entry.name.toLowerCase() === name.toLowerCase(),
          )
        ) {
          return { ok: false, error: "A tag with that name already exists." };
        }
        tagList.push({ name, count: 0, starred: false });
        return { ok: true, affected: null };
      }
      if (input.kind === "tag.toGroup") {
        /** The main process refuses both of these before the server is asked. */
        if (!tagList.some((entry) => entry.name === input.name)) {
          return {
            ok: false,
            error: "No tag has that name. Choose one from the list.",
          };
        }
        if (
          groupList.some(
            (entry) => entry.name.toLowerCase() === input.name.toLowerCase(),
          )
        ) {
          return {
            ok: false,
            error: "A tag group with that name already exists.",
          };
        }
        groupList.push({ name: input.name, tagNames: [] });
        retag(input.name, null);
        return { ok: true, affected: null };
      }
      if (input.kind === "group.merge") {
        const from = groupList.find((entry) => entry.name === input.from);
        const to = groupList.find((entry) => entry.name === input.to);
        if (!from || !to) return { ok: false, error: "Tag group not found." };
        if (from === to) {
          return {
            ok: false,
            error: "Choose a different tag group to merge into.",
          };
        }
        const added = from.tagNames.filter((tag) => !to.tagNames.includes(tag));
        to.tagNames.push(...added);
        groupList.splice(groupList.indexOf(from), 1);
        return { ok: true, affected: added.length };
      }
      if (input.kind === "group.create") {
        if (
          groupList.some(
            (entry) => entry.name.toLowerCase() === input.name.toLowerCase(),
          )
        ) {
          return {
            ok: false,
            error: "A tag group with that name already exists.",
          };
        }
        groupList.push({ name: input.name, tagNames: [] });
      }
      if (input.kind === "group.add") {
        const group = groupList.find((entry) => entry.name === input.group);
        if (!group) return { ok: false, error: "Tag group not found." };
        group.tagNames.push(input.tag);
      }
      if (input.kind === "group.remove") {
        const group = groupList.find((entry) => entry.name === input.group);
        if (!group) return { ok: false, error: "Tag or tag group not found." };
        /** The server answers ok for a tag that isn't in the group. */
        group.tagNames = group.tagNames.filter((tag) => tag !== input.tag);
      }
      if (input.kind === "group.rename") {
        const group = groupList.find((entry) => entry.name === input.from);
        if (!group) return { ok: false, error: "Tag group not found." };
        group.name = input.to;
      }
      if (input.kind === "group.delete") {
        const gone = groupList.findIndex((entry) => entry.name === input.name);
        if (gone === -1) return { ok: false, error: "Tag group not found." };
        groupList.splice(gone, 1);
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
      if (input.kind === "folder.move") {
        /** The server's checks, in its order and its words. */
        const moved = folderList.find((entry) => entry.id === input.id);
        if (!moved) return { ok: false, error: "Folder no longer exists." };
        const above = new Set([input.id]);
        for (let parent = input.parentId; parent;) {
          if (above.has(parent)) {
            return { ok: false, error: "A folder cannot contain itself." };
          }
          above.add(parent);
          const at = parent;
          const row = folderList.find((entry) => entry.id === at);
          if (!row) {
            return { ok: false, error: "Destination folder no longer exists." };
          }
          parent = row.parentId;
        }
        const rest = folderList.filter((entry) => entry.id !== input.id);
        const before = input.beforeId
          ? rest.findIndex(
              (entry) =>
                entry.id === input.beforeId &&
                entry.parentId === input.parentId,
            )
          : rest.length;
        if (before < 0) {
          return { ok: false, error: "The destination changed. Try again." };
        }
        moved.parentId = input.parentId;
        rest.splice(before, 0, moved);
        folderList.splice(0, folderList.length, ...rest);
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
      return { ok: true, affected: null };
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
  const holdBrowse = () => {
    const gate = Promise.withResolvers<void>();
    browsing.until = gate.promise;
    return gate.resolve;
  };
  const failBrowse = () => {
    browsing.fails = true;
  };
  const holdTags = () => {
    const gate = Promise.withResolvers<void>();
    heldTags.until = gate.promise;
    return gate.resolve;
  };
  return {
    api,
    calls,
    viewList,
    refusing,
    hold,
    holdList,
    holdFolders,
    holdBrowse,
    failBrowse,
    many,
    trash,
    inbox,
    holdTags,
    reads,
    stored,
  };
}

let container: HTMLDivElement;
let root: Root;

/** Puts an empty page in place for one test. */
export function mount() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
}

/** Takes the page away again, and the fake server with it. */
export function unmount() {
  act(() => root.unmount());
  container.remove();
  delete window.pondRemoteLibrary;
}

/** The page under test. */
export function page() {
  return container;
}

export async function settle() {
  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

export function field(label: string): HTMLInputElement {
  const byLabel = [...container.querySelectorAll("label")].find(
    (element) => element.textContent?.trim() === label,
  );
  const input = byLabel?.htmlFor
    ? container.querySelector<HTMLInputElement>(`[id="${byLabel.htmlFor}"]`)
    : container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`No field labelled ${label}`);
  return input;
}

export async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export async function submit(input: HTMLInputElement) {
  await act(async () => {
    input.form?.requestSubmit();
  });
  await settle();
}

export function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((element) =>
    element.textContent?.includes(name),
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

/** A folder's chip in Save Details, as distinct from its row in the sidebar. */
export function chip(name: string): HTMLButtonElement {
  const found = [
    ...container.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Save Details"] button',
    ),
  ].find((element) => element.textContent?.includes(name));
  if (!found) throw new Error(`No chip ${name}`);
  return found;
}

export function dialogButton(name: string): HTMLButtonElement {
  const found = [
    ...document.body.querySelectorAll<HTMLButtonElement>(
      '[role="dialog"] button, [role="alertdialog"] button',
    ),
  ].find((element) => element.textContent?.trim() === name);
  if (!found) throw new Error(`No dialog button ${name}`);
  return found;
}

/** Opens a row's menu and picks an item from it. */
export async function choose(trigger: string, item: string) {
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

/** Opens a row's menu, then a submenu in it, and picks one of the submenu's rows. */
export async function chooseIn(trigger: string, submenu: string, item: string) {
  await choose(trigger, submenu);
  const entry = [
    ...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((element) => element.textContent?.trim() === item);
  if (!entry) throw new Error(`No menu item ${item} under ${submenu}`);
  await act(async () => entry.click());
  await settle();
}

/** The names a submenu offers, once it is open. */
export function offered(except: ReadonlyArray<string>) {
  return [
    ...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].flatMap((element) => {
    const name = element.textContent?.trim() ?? "";
    return except.includes(name) ? [] : [name];
  });
}

/** Everything the Tags sidebar shows, with the note under its list. */
export function tagsSection() {
  return container.querySelector('nav[aria-label="Tags"]')?.textContent ?? "";
}

/** A Save's card in the list, by its title. */
export function card(title: string) {
  const found = [
    ...container.querySelectorAll<HTMLButtonElement>(
      'ul[aria-label="Saves"] button',
    ),
  ].find((element) => element.textContent?.includes(title));
  if (!found) throw new Error(`No card ${title}`);
  return found;
}

/** Clicks a Save's card, with Shift, Command or Control held or none. */
export async function click(title: string, modifier: MouseEventInit = {}) {
  await act(async () => {
    card(title).dispatchEvent(
      new MouseEvent("click", { bubbles: true, ...modifier }),
    );
  });
  await settle();
}

/** The panel shown while two or more Saves are selected. */
export function panel() {
  return container.querySelector<HTMLElement>('[aria-label="Selected Saves"]');
}

/** A button in the selection panel, by its name. */
export function inPanel(name: string) {
  const found = [
    ...(panel()?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ].find((element) => element.textContent?.trim() === name);
  if (!found) throw new Error(`No ${name} in the selection`);
  return found;
}

/** A star of the selection panel's rating, by its label. */
export function star(label: string) {
  const found = panel()?.querySelector<HTMLElement>(
    `[role="radio"][aria-label="${label}"]`,
  );
  if (!found) throw new Error(`No ${label} in the selection`);
  return found;
}

/** A server holding three Saves, in the order the list shows them. */
export function threeSaves() {
  const fake = fakeApi();
  fake.stored.push(
    remoteSave("save-2", "Granite steps", "https://example.com/steps"),
    remoteSave("save-3", "Salt marsh", "https://example.com/marsh"),
  );
  return fake;
}

/** The cards in the list of Saves, each as its text. */
export function titles() {
  return [...container.querySelectorAll('ul[aria-label="Saves"] li')].map(
    (card) => card.textContent,
  );
}

/** A sidebar row that narrows the list, by its section and name. */
export function sidebarRow(section: string, name: string) {
  const row = [
    ...container.querySelectorAll<HTMLButtonElement>(
      `nav[aria-label="${section}"] button[aria-pressed]`,
    ),
  ].find((element) => element.textContent === name);
  if (!row) throw new Error(`No ${name} in ${section}`);
  return row;
}

/** Narrows the list to a sidebar row's Saves. */
export async function open(section: string, name: string) {
  const row = sidebarRow(section, name);
  await act(async () => row.click());
  await settle();
  return row;
}

/** The window comes forward, which rereads what it shows. */
export async function comeForward() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await settle();
  await settle();
}

/** Types into the open prompt and confirms it. */
export async function answer(value: string, confirm: string) {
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
export function folderRows() {
  return [...container.querySelectorAll('nav[aria-label="Folders"] li')].map(
    (row) => row.textContent,
  );
}

/** A sidebar section's rows, each as its name followed by its count. */
export function sidebarRows(section: string) {
  return [...container.querySelectorAll(`nav[aria-label="${section}"] li`)].map(
    (row) => row.textContent,
  );
}

/** Shows the window, before anything is typed into it. */
export async function show() {
  act(() => root.render(<RemoteLibraryWindow />));
  await settle();
}

export async function connect() {
  await show();
  await type(field("Address"), "100.64.0.2");
  await type(field("Token"), "secret");
  await submit(field("Token"));
}

export function details(): HTMLElement | null {
  return container.querySelector<HTMLElement>('[aria-label="Save Details"]');
}

/** A star of the rating in Save Details, by how many it stands for. */
export function detailStar(count: number) {
  return details()?.querySelector<HTMLElement>(
    `[role="radio"][aria-label="${count} ${count === 1 ? "Star" : "Stars"}"]`,
  );
}

export function tagNames(): Array<string> {
  const details = container.querySelector('[aria-label="Save Details"]');
  return [
    ...(details?.querySelectorAll('button[aria-label^="Remove tag "]') ?? []),
  ].map((element) =>
    (element.getAttribute("aria-label") ?? "").slice("Remove tag ".length),
  );
}
