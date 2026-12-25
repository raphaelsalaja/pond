import "@/app/effects/save-library-bridge";
import { PrefsSchema } from "@pond/schema";
import { EMPTY_QUERY } from "@pond/schema/filters/types";
import { mediaEmbeddingVersion } from "@shared/embeddings";
import type { SelectionSummary } from "@shared/selection-summary";
import type { WireSyncAction } from "@shared/wire";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentLocation, openLibraryAt } from "@/app/test/library-router";
import {
  closeFolderPicker,
  folderPickerStore,
} from "@/features/library/state/folder-picker";
import {
  getViewState,
  resetFilters,
  setQuery,
} from "@/features/library/state/view-store";
import { startViewUrlSync } from "@/features/library/state/view-url";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { showInspectorView } from "@/features/saves/state/inspector-view";
import { pool } from "@/features/saves/state/pool";
import { setSaveViewerFileIndex } from "@/features/saves/state/save-viewer";
import { primarySelection } from "@/features/saves/state/selection";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { SaveInspector } from ".";

let host: HTMLDivElement;
let root: Root;
let stopViewUrlSync: (() => void) | undefined;

const coldRows = [
  wireSave({
    id: "cold",
    notes: "Other",
    source: "local",
    url: "https://other.test",
    tags: ["Shared"],
    fileSize: 2048,
  }),
];

function queryCalls() {
  return vi.mocked(window.pond.query).mock.calls;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  pool.clear();
  setSaveViewerFileIndex(null);
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
      "folders.list": () => [],
      "folders.memberships": () => [],
      "tags.list": () => [],
      "tagGroups.list": () => [],
      "folders.create": ({ name }) => ({
        id: "created",
        parentId: null,
        name,
        color: null,
        sortOrder: 0,
        createdAt: new Date(0),
      }),
      "folders.assign": () => ({ ok: true, undoId: null }),
      "saves.bulkEdit": () => ({ changed: 2, undoId: null }),
      "saves.patchDerived": () => ({ ok: true }),
      "saves.rawJson": ({ id }) => ({
        id,
        rawJson: pool.get(id)?.rawJson ?? null,
      }),
      "saves.getMany": () => coldRows,
      "saves.mentionedBy": () => ({ ids: [] }),
      "excerpts.list": () => [],
    },
  });
  const save = normalise(
    SavePatchSchema.parse({
      id: "a",
      title: "Screenshot",
      description: "Captured page description",
      source: "local",
      notes: "First",
      url: "https://example.test",
      tags: ["Shared", "One"],
      rating: 3,
      width: 640,
      height: 480,
      fileSize: 1024,
    }),
  );
  if (!save) throw new Error("Invalid Save fixture");
  pool.upsert(save);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  pool.clear();
  setSaveViewerFileIndex(null);
  showInspectorView("details");
  stopViewUrlSync?.();
  stopViewUrlSync = undefined;
  resetFilters();
});

function setInput(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("loads the complete selection before displaying mixed notes, tags and total size", async () => {
  await act(async () =>
    root.render(
      <SaveInspector
        saveId="a"
        saveIds={["a", "cold"]}
        folders={[{ id: "folder", name: "Inspiration", count: 1 }]}
      />,
    ),
  );
  expect(window.pond.query).toHaveBeenCalledWith("saves.getMany", {
    ids: ["cold"],
  });
  expect(host.textContent).toContain("One1/2");
  expect(host.textContent).toContain("Inspiration1/2");
  expect(
    host.querySelector<HTMLTextAreaElement>('[aria-label="Notes"]')
      ?.placeholder,
  ).toBe("Multiple notes");
  const title = host.querySelector<HTMLTextAreaElement>('[aria-label="Title"]');
  const description = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Description"]',
  );
  expect(title?.disabled).toBe(true);
  expect(title?.placeholder).toBe("Multiple titles");
  expect(description?.disabled).toBe(true);
  expect(description?.placeholder).toBe("Multiple descriptions");

  expect(host.textContent).toContain("2 items selected");
  expect(host.textContent).toContain("3 KiB");
  expect(host.textContent).not.toContain("Dimensions");
});

it("uses available thumbnails for the multi-selection stack before title fallbacks", async () => {
  const missing = normalise(
    SavePatchSchema.parse({
      id: "missing-preview",
      title: "Missing preview",
      source: "local",
      files: [],
    }),
  );
  if (!missing) throw new Error("Invalid missing preview fixture");
  pool.upsert(missing);

  const ids = [missing.id];
  for (let index = 1; index <= 4; index++) {
    const save = normalise(
      SavePatchSchema.parse({
        id: `preview-${index}`,
        title: `Preview ${index}`,
        source: "local",
        files: [
          {
            kind: "original",
            path: `preview-${index}.jpg`,
            sha256: `0123456789abcde${index}`,
            size: 1024,
            mimeType: "image/jpeg",
          },
        ],
      }),
    );
    if (!save) throw new Error(`Invalid preview ${index} fixture`);
    pool.upsert(save);
    ids.push(save.id);
  }

  await act(async () =>
    root.render(<SaveInspector saveId={ids[0] ?? ""} saveIds={ids} />),
  );

  expect(host.querySelectorAll("figure img")).toHaveLength(4);
  expect(host.textContent).not.toContain("Missing preview");
});

it("shows the title, note, and property cards in one column", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  pool.upsert({
    ...current,
    source: "twitter",
    author: "Example Author",
    notes: null,
    savedAt: Date.UTC(2026, 0, 2),
    createdAt: Date.UTC(2026, 0, 1),
    rawJson: {
      extractorId: "test",
      extractedAt: "2026-01-01T00:00:00.000Z",
      capture: {
        id: "a",
        source: "twitter",
        url: "https://example.test",
        media: [],
        metrics: { likes: 42, views: 120 },
      },
    },
  });
  await act(async () => root.render(<SaveInspector saveId="a" />));
  const title = host.querySelector<HTMLTextAreaElement>('[aria-label="Title"]');
  expect(title?.value).toBe("Screenshot");
  expect(title?.readOnly).toBe(false);
  expect(title?.placeholder).toBe("Untitled");
  expect(title?.closest('[data-slot="root"]')).toMatchObject({
    dataset: { size: "sm", variant: "borderless" },
  });
  expect(host.querySelector('[aria-label="Source URL"]')).toBeNull();

  expect(
    host.querySelector<HTMLTextAreaElement>('[aria-label="Notes"]')
      ?.placeholder,
  ).toBe("Add a note");

  expect(
    [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent),
  ).toEqual(["Details", "Related"]);
  expect(host.querySelector('[aria-label="Save Info"]')).toBeNull();
  expect(
    [...host.querySelectorAll("h3")].map((heading) => heading.textContent),
  ).toEqual(
    expect.arrayContaining(["Folders", "Tags", "Note", "Source", "Metadata"]),
  );
  expect(host.querySelector('[aria-label="Add Tag"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Add Folder"]')).not.toBeNull();

  expect(host.textContent).toContain("Likes42");
  expect(host.textContent).toContain("Views120");
  expect(
    host
      .querySelector('[role="radiogroup"][aria-label="Rating"] [data-filled]')
      ?.getAttribute("aria-label"),
  ).toBe("1 Star");
  expect(
    host.querySelectorAll('[role="radiogroup"] [data-filled]'),
  ).toHaveLength(3);
  expect(host.textContent).toContain("Added");
  expect(host.textContent).toContain("Modified");
  expect(host.textContent).toContain("Dimensions640 × 480");
  expect(host.textContent).toContain("IDa");
  expect(host.textContent).not.toContain("Additional Details");
  expect(host.querySelector("details:not([open])")).toBeNull();
  expect(
    [...host.querySelectorAll("button")].some(
      (button) => button.textContent?.trim() === "Export",
    ),
  ).toBe(false);
});

it("hides empty read-only sections and keeps empty addable sections", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  pool.upsert({
    ...current,
    tags: [],
    rawJson: null,
    author: null,
  });

  await act(async () => root.render(<SaveInspector saveId="a" />));

  const headings = [...host.querySelectorAll("h3")].map(
    (heading) => heading.textContent,
  );
  expect(headings).toEqual(expect.arrayContaining(["Tags", "Folders"]));
  expect(headings).not.toContain("Activity");
  expect(host.textContent).toContain("No Tags Selected");
  expect(host.textContent).toContain("No Folders Selected");
  expect(host.querySelector('[aria-label="Add Tag"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Add Folder"]')).not.toBeNull();
});

it("removes only the clicked folder immediately for every selected Save", async () => {
  await act(async () =>
    root.render(
      <SaveInspector
        saveId="a"
        saveIds={["a", "cold"]}
        folders={[{ id: "folder", name: "Inspiration", count: 1 }]}
      />,
    ),
  );
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        '[aria-label="Remove folder Inspiration"]',
      )
      ?.click(),
  );
  expect(window.pond.query).toHaveBeenCalledWith("folders.assign", {
    saveIds: ["a", "cold"],
    addIds: [],
    removeIds: ["folder"],
  });
  expect(host.textContent).not.toContain("Apply");
});

it("leaves Inbox processing to the Inbox", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  pool.upsert({ ...current, inboxState: "review" });
  await act(async () => root.render(<SaveInspector saveId="a" />));
  expect(host.textContent).not.toContain("Mark Processed");
  expect(host.querySelector('[aria-label="Remove from Inbox"]')).toBeNull();
});

it("hides Modified when it shows the same date as Added", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  const day = Date.UTC(2026, 0, 1, 12);
  pool.upsert({ ...current, savedAt: day, createdAt: day + 60_000 });
  await act(async () => root.render(<SaveInspector saveId="a" />));

  expect(host.textContent).toContain("Added");
  expect(host.textContent).not.toContain("Modified");
});

it("shows the full caption a post was saved with", async () => {
  const caption =
    "Morning light over the harbour\n\nShot on film. Credit: @studio\n#harbour #film";
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  pool.upsert({
    ...current,
    source: "instagram",
    title: "Morning light over the harbour",
    description: caption,
    mediaType: "image",
    files: [
      {
        kind: "original",
        path: "post.jpg",
        sha256: "0123456789abcdef",
        size: 1024,
        mimeType: "image/jpeg",
      },
    ],
  });
  await act(async () => root.render(<SaveInspector saveId="a" />));

  expect(host.querySelector('[aria-label="Copy Description"]')).not.toBeNull();
  expect(host.textContent).toContain("Credit: @studio");
  expect(host.textContent).toContain("#harbour #film");
});

it("shows enrichment output and suggested tags", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  pool.upsert({
    ...current,
    caption: "A dashboard with charts",
    captionModel: "florence",
    ocrText: "Revenue 42%",
    ocrModel: "florence",
    suggestedTags: ["Dashboard", "One"],
    sensitiveScore: 0.99,
  });
  await act(async () => root.render(<SaveInspector saveId="a" />));

  expect(host.textContent).toContain("SensitivityLikely Sensitive");
  expect(host.textContent).toContain("A dashboard with charts");
  expect(host.textContent).toContain("Revenue 42%");
  expect(host.querySelector('[aria-label="Copy Caption"]')).not.toBeNull();
  expect(host.textContent).not.toContain("Dashboard");

  const trigger = host.querySelector<HTMLButtonElement>(
    '[aria-label="Add Tag"]',
  );
  if (!trigger) throw new Error("Missing Add Tag");
  await act(async () => trigger.click());
  const rows = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="menu"] [role="menuitemcheckbox"]',
    ),
  ].map((item) => item.textContent);
  expect(document.querySelector('[role="menu"]')?.textContent).toContain(
    "Suggested",
  );
  expect(rows[0]).toBe("Dashboard");
});

it("toggles Favorite from the inspector without touching the rating", async () => {
  await act(async () => root.render(<SaveInspector saveId="a" />));
  const favorite = host.querySelector<HTMLButtonElement>(
    '[aria-label="Favorite"]',
  );
  if (!favorite) throw new Error("Missing Favorite toggle");
  expect(favorite.getAttribute("aria-pressed")).toBe("false");
  await act(async () => favorite.click());

  expect(window.pond.query).toHaveBeenCalledWith("saves.bulkEdit", {
    ids: ["a"],
    operation: { kind: "favorite", favorite: true },
  });
  expect(pool.get("a")).toMatchObject({ favorite: true, rating: 3 });
  await vi.waitFor(() =>
    expect(
      host
        .querySelector('[aria-label="Favorite"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true"),
  );
});

it("leaves focus where it was when Favorite is pressed", async () => {
  await act(async () => root.render(<SaveInspector saveId="a" />));
  const favorite = host.querySelector<HTMLButtonElement>(
    '[aria-label="Favorite"]',
  );
  if (!favorite) throw new Error("Missing Favorite toggle");
  const press = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
  });
  favorite.dispatchEvent(press);

  expect(press.defaultPrevented).toBe(true);
});

it("clears a sensitive flag from the Sensitivity property", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  pool.upsert({
    ...current,
    sensitiveScore: 0.99,
    sensitiveModel: "model@revision",
  });
  await act(async () => root.render(<SaveInspector saveId="a" />));
  const flag = [...host.querySelectorAll<HTMLElement>("span")].find(
    (node) => node.textContent === "Sensitivity" && node.children.length === 0,
  )?.parentElement;
  if (!flag) throw new Error("Missing sensitive flag");
  await act(async () => {
    flag.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 12,
        clientY: 12,
      }),
    );
  });
  const action = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'),
  ].find((item) => item.textContent?.includes("Sensitive Content"));
  if (!action) throw new Error("Missing Sensitive Content action");
  expect(action.getAttribute("aria-checked")).toBe("true");
  await act(async () => action.click());
  expect(pool.get("a")?.sensitiveScore).toBe(0);
  expect(pool.get("a")?.sensitiveModel).toBe("manual:not-sensitive");
  expect(window.pond.query).toHaveBeenCalledWith("saves.patchDerived", {
    id: "a",
    patch: {
      sensitiveScore: 0,
      sensitiveModel: "manual:not-sensitive",
    },
  });
});

it("marks text an agent wrote and clears it", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  bridge.use({ tx: async () => undefined });
  pool.upsert({
    ...current,
    caption: "A red bicycle.",
    captionModel: "agent:test-model",
    ocrText: "SALE",
    ocrModel: "local-model",
  });
  await act(async () => root.render(<SaveInspector saveId="a" />));
  const section = (text: string) =>
    [...host.querySelectorAll("section")].findLast((node) =>
      node.textContent?.includes(text),
    );
  expect(section("A red bicycle.")?.textContent).toContain("Added by Agent");
  expect(section("SALE")?.textContent).not.toContain("Added by Agent");
  expect(host.querySelector('[aria-label="Clear Detected Text"]')).toBeNull();

  const clear = host.querySelector<HTMLElement>('[aria-label="Clear Caption"]');
  if (!clear) throw new Error("Missing Clear Caption");
  await act(async () => clear.click());

  expect(bridge.spy("tx")).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "a",
      before: { caption: "A red bicycle.", captionModel: "agent:test-model" },
      patch: { caption: null, captionModel: null },
    }),
  );
  expect(host.textContent).not.toContain("A red bicycle.");
  expect(host.textContent).toContain("SALE");
});

it("shows and clears an agent's transcript that the Library list left out", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  bridge.use({
    tx: async () => undefined,
    query: { "saves.transcript": () => ({ transcript: "See you tomorrow." }) },
  });
  const stamp = { transcript: null, transcriptModel: "agent:test-model" };
  pool.upsert({ ...current, ...stamp });
  await act(async () => root.render(<SaveInspector saveId="a" />));
  expect(host.textContent).toContain("See you tomorrow.");
  expect(host.textContent).toContain("Added by Agent");

  const clear = host.querySelector<HTMLElement>(
    '[aria-label="Clear Transcript"]',
  );
  if (!clear) throw new Error("Missing Clear Transcript");
  await act(async () => clear.click());

  /** The stored text goes along, so the change is checked against it and Undo can restore it. */
  expect(bridge.spy("tx")).toHaveBeenCalledWith(
    expect.objectContaining({
      before: { ...stamp, transcript: "See you tomorrow." },
      patch: { transcript: null, transcriptModel: null },
    }),
  );
  expect(host.textContent).not.toContain("See you tomorrow.");
});

it("assigns a mixed folder immediately from the inspector menu", async () => {
  await act(async () =>
    root.render(
      <SaveInspector
        saveId="a"
        saveIds={["a", "cold"]}
        folders={[{ id: "folder", name: "Inspiration", count: 1 }]}
      />,
    ),
  );
  const trigger = host.querySelector<HTMLButtonElement>(
    '[aria-label="Add Folder"]',
  );
  if (!trigger) throw new Error("Missing Add Folder");
  await act(async () => trigger.click());
  const checkbox = document.querySelector<HTMLElement>(
    '[role="menuitemcheckbox"]',
  );
  if (!checkbox) throw new Error("Missing folder checkbox");
  expect(checkbox.dataset.selection).toBe("mixed");
  expect(checkbox.getAttribute("aria-description")).toBe("Some selected");
  await act(async () => checkbox.click());
  expect(window.pond.query).toHaveBeenCalledWith("folders.assign", {
    saveIds: ["a", "cold"],
    addIds: ["folder"],
    removeIds: [],
  });
});

it("adds each folder you tick while the menu stays open", async () => {
  await act(async () =>
    root.render(
      <SaveInspector
        saveId="a"
        folders={[
          { id: "inspiration", name: "Inspiration", count: 0 },
          { id: "reference", name: "Reference", count: 0 },
        ]}
      />,
    ),
  );
  const trigger = host.querySelector<HTMLButtonElement>(
    '[aria-label="Add Folder"]',
  );
  if (!trigger) throw new Error("Missing Add Folder");
  await act(async () => trigger.click());
  for (const name of ["Inspiration", "Reference"]) {
    const row = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'),
    ].find((item) => item.textContent?.includes(name));
    if (!row) throw new Error(`Missing ${name}`);
    await act(async () => row.click());
  }

  expect(queryCalls().filter(([name]) => name === "folders.assign")).toEqual([
    [
      "folders.assign",
      { saveIds: ["a"], addIds: ["inspiration"], removeIds: [] },
    ],
    [
      "folders.assign",
      { saveIds: ["a"], addIds: ["reference"], removeIds: [] },
    ],
  ]);
  expect(
    document.querySelector('[aria-label="Search Folders"]')?.isConnected,
  ).toBe(true);
  const multiple = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent === "Select Multiple");
  if (!multiple) throw new Error("Missing Select Multiple action");
  const assignsBefore = queryCalls().filter(
    ([name]) => name === "folders.assign",
  ).length;
  await act(async () => multiple.click());
  expect(folderPickerStore.state.mode).toBe("multiple");
  expect(folderPickerStore.state.ids).toEqual(["a"]);
  closeFolderPicker();
  expect(
    queryCalls().filter(([name]) => name === "folders.assign").length,
  ).toBe(assignsBefore);
});

it("assigns a folder created from the folder search", async () => {
  const assigned = Promise.withResolvers<void>();
  bridge.use({
    query: {
      "folders.assign": () => {
        assigned.resolve();
        return { ok: true, undoId: null };
      },
    },
  });
  await act(async () => root.render(<SaveInspector saveId="a" folders={[]} />));
  const trigger = host.querySelector<HTMLButtonElement>(
    '[aria-label="Add Folder"]',
  );
  if (!trigger) throw new Error("Missing Add Folder");
  await act(async () => trigger.click());
  const search = document.querySelector<HTMLInputElement>(
    '[aria-label="Search Folders"]',
  );
  if (!search) throw new Error("Missing folder search");
  await act(async () => setInput(search, "Moodboard"));
  const create = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent === "Create “Moodboard”");
  if (!create) throw new Error("Missing create row");
  await act(async () => create.click());

  expect(window.pond.query).toHaveBeenCalledWith("folders.create", {
    name: "Moodboard",
  });
  await act(async () => assigned.promise);
  expect(window.pond.query).toHaveBeenCalledWith("folders.assign", {
    saveIds: ["a"],
    addIds: ["created"],
    removeIds: [],
  });
});

it("shows an assigned nested folder as one breadcrumb with its full path", async () => {
  await act(async () =>
    root.render(
      <SaveInspector
        saveId="a"
        folders={[
          { id: "parent", name: "Knowledge Base", count: 0 },
          { id: "child", name: "Design", parentId: "parent", count: 1 },
        ]}
      />,
    ),
  );
  const chip = host.querySelector<HTMLElement>(
    '[title="Knowledge Base / Design"]',
  );
  expect(chip?.textContent).toContain("Knowledge Base");
  expect(chip?.textContent).toContain("›");
  expect(chip?.textContent).toContain("Design");
  expect(
    host.querySelector('[aria-label="Remove folder Knowledge Base / Design"]'),
  ).not.toBeNull();
});

const folderRows = () => [
  ...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'),
];

it("lists folders with their parent as a breadcrumb and filters by search", async () => {
  await act(async () =>
    root.render(
      <SaveInspector
        saveId="a"
        folders={[
          { id: "parent", name: "Reference", count: 0 },
          {
            id: "child",
            name: "A very long collection name that needs truncation",
            parentId: "parent",
            count: 0,
          },
          { id: "standalone", name: "Loose Saves", count: 0 },
        ]}
      />,
    ),
  );
  const trigger = host.querySelector<HTMLButtonElement>(
    '[aria-label="Add Folder"]',
  );
  if (!trigger) throw new Error("Missing Add Folder");
  await act(async () => trigger.click());
  expect(folderRows()).toHaveLength(3);

  const search = document.querySelector<HTMLInputElement>(
    '[aria-label="Search Folders"]',
  );
  if (!search) throw new Error("Missing folder search");
  await act(async () => setInput(search, "collection"));
  expect(folderRows()).toHaveLength(1);
  expect(folderRows()[0]?.querySelector("[title]")?.getAttribute("title")).toBe(
    "Reference › A very long collection name that needs truncation",
  );
});

it("creates a folder from the search text", async () => {
  await act(async () =>
    root.render(
      <SaveInspector
        saveId="a"
        folders={[{ id: "folder", name: "Inspiration", count: 0 }]}
      />,
    ),
  );
  const trigger = host.querySelector<HTMLButtonElement>(
    '[aria-label="Add Folder"]',
  );
  if (!trigger) throw new Error("Missing Add Folder");
  await act(async () => trigger.click());
  const search = document.querySelector<HTMLInputElement>(
    '[aria-label="Search Folders"]',
  );
  if (!search) throw new Error("Missing folder search");
  await act(async () => setInput(search, "Moodboard"));
  const create = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent === "Create “Moodboard”");
  if (!create) throw new Error("Missing create row");
  await act(async () => create.click());
  expect(window.pond.query).toHaveBeenCalledWith("folders.create", {
    name: "Moodboard",
  });
});

it("explains why Related is empty before the save is indexed", async () => {
  await act(async () => root.render(<SaveInspector saveId="a" />));
  const tab = [
    ...host.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ].find((entry) => entry.textContent === "Related");
  if (!tab) throw new Error("Missing Related tab");
  await act(async () => tab.click());
  expect(host.textContent).toContain("Not Indexed Yet");
  expect(window.pond.query).not.toHaveBeenCalledWith(
    "saves.related",
    expect.anything(),
  );
});

it("opens on Related when another surface asks for it", async () => {
  showInspectorView("related");
  await act(async () => root.render(<SaveInspector saveId="a" />));
  const selected = host.querySelector('[role="tab"][aria-selected="true"]');
  expect(selected?.textContent).toBe("Related");
  expect(host.textContent).toContain("Not Indexed Yet");
});

it("loads Related Saves only when its tab opens and opens a selected Save", async () => {
  const current = pool.get("a");
  if (!current) throw new Error("Missing Save fixture");
  pool.upsert({ ...current, clipModel: mediaEmbeddingVersion() });
  const relatedRows = [
    wireSave({
      id: "related",
      title: "Related Save",
      source: "local",
      url: "pond:local/related",
      mediaType: "image",
      files: [
        {
          kind: "original",
          path: "related.jpg",
          mimeType: "image/jpeg",
          sha256: "0123456789abcdef",
          size: 1024,
        },
      ],
    }),
  ];
  bridge.use({
    query: {
      "saves.related": () => ({
        items: [{ id: "related", score: 0.9, reason: "semantically-related" }],
      }),
      "saves.getMany": () => relatedRows,
      "saves.rawJson": ({ id }) => ({ id, rawJson: null }),
    },
    /** The related Save's image card paces its motion by the host's thermal state. */
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
  });

  await act(async () => root.render(<SaveInspector saveId="a" />));
  expect(window.pond.query).not.toHaveBeenCalledWith(
    "saves.related",
    expect.anything(),
  );

  const trigger = [
    ...host.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ].find((tab) => tab.textContent === "Related");
  if (!trigger) throw new Error("Missing Related tab");
  expect(trigger.getAttribute("aria-selected")).toBe("false");
  await act(async () => trigger.click());
  expect(trigger.getAttribute("aria-selected")).toBe("true");
  expect(
    host.querySelector('[aria-label="Notes"]')?.closest("[hidden]"),
  ).not.toBeNull();

  expect(window.pond.query).toHaveBeenCalledWith("saves.related", {
    id: "a",
    limit: 12,
  });
  expect(
    queryCalls().every(([name]) =>
      [
        "saves.rawJson",
        "saves.related",
        "saves.getMany",
        "saves.mentionedBy",
        "excerpts.list",
      ].includes(name),
    ),
  ).toBe(true);
  const related = host.querySelector<HTMLButtonElement>(
    '[aria-label="Open Related Save"]',
  );
  expect(related).not.toBeNull();
  await act(async () => related?.click());
  expect(primarySelection.get()).toBe("related");
});

it("opens tagged saves from a tag chip without removing the tag", async () => {
  const router = await openLibraryAt("/?save=a");
  stopViewUrlSync = startViewUrlSync(router);
  setQuery({
    combinator: "and",
    rules: [{ field: "tags", operator: "some", value: ["Other"] }],
  });

  await act(async () => root.render(<SaveInspector saveId="a" />));
  const remove = host.querySelector<HTMLButtonElement>(
    '[aria-label="Remove tag One"]',
  );
  const tag = [...host.querySelectorAll("span")].find(
    (node) => node.textContent === "One" && node.children.length === 0,
  );
  if (!remove || !tag) throw new Error("Missing tag One");

  await act(async () => remove.click());
  expect(window.pond.query).toHaveBeenCalledWith("saves.bulkEdit", {
    ids: ["a"],
    operation: { kind: "tags", tags: ["One"], mode: "remove" },
  });
  expect(currentLocation(router).pathname).toBe("/");
  expect(currentLocation(router).search).toMatchObject({ save: "a" });

  const callsBeforeOpen = queryCalls().length;
  await act(async () => tag.click());
  expect(window.pond.query).toHaveBeenCalledTimes(callsBeforeOpen);
  expect(currentLocation(router).pathname).toBe("/tags/One");
  expect(getViewState().query).toEqual(EMPTY_QUERY);
});

it("lists the Notes that mention the Save and follows a Note that drops its link", async () => {
  const noteRow = wireSave({
    id: "note",
    title: "Moodboard Note",
    source: "local",
    url: "pond:local/note",
    mediaType: "text",
    description: "[Screenshot](pond://item/a)",
  });
  let mentioning = ["note"];
  bridge.use({
    query: {
      "saves.mentionedBy": () => ({ ids: mentioning }),
      "saves.getMany": () => [noteRow],
    },
  });

  await act(async () => root.render(<SaveInspector saveId="a" />));
  expect(window.pond.query).toHaveBeenCalledWith("saves.mentionedBy", {
    id: "a",
  });
  const list = host.querySelector('[aria-label="Mentioned In"]');
  expect(list?.textContent).toBe("Moodboard Note");

  const link = list?.querySelector("a");
  await act(async () => link?.click());
  expect(primarySelection.get()).toBe("note");

  vi.useFakeTimers();
  try {
    mentioning = [];
    const edited: WireSyncAction = {
      id: 1,
      batchId: null,
      modelName: "save",
      modelId: "note",
      action: "U",
      data: null,
      actor: "user",
      actorReason: "user:edit-note",
      createdAt: 0,
    };
    await act(async () => {
      bridge.emit("onSyncAction", edited);
      await vi.advanceTimersByTimeAsync(500);
    });
  } finally {
    vi.useRealTimers();
  }
  expect(host.querySelector('[aria-label="Mentioned In"]')).toBeNull();
});

it("lists the passages kept from the Save, with how each stands, and drops one that is deleted", async () => {
  const kept = {
    id: "01JD0000000000000000000000",
    version: 1,
    kind: "text" as const,
    source: "a",
    asset: "note.md",
    sourceTitle: "Screenshot",
    sourceSha256: "0".repeat(64),
    capturedAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    actor: "user" as const,
    comments: [],
    selector: {
      quote: { exact: "The effect held.", prefix: "", suffix: "" },
      position: { start: 0, end: 16 },
      heading: null,
    },
    body: "The effect held.",
  };
  let views = [
    {
      excerpt: kept,
      state: "changed" as const,
      match: null,
      sourceTitle: "Screenshot",
    },
  ];
  bridge.use({ query: { "excerpts.list": () => views } });

  await act(async () => root.render(<SaveInspector saveId="a" />));
  expect(window.pond.query).toHaveBeenCalledWith("excerpts.list", {
    sourceId: "a",
    limit: 1000,
    offset: 0,
  });
  const list = host.querySelector('[aria-label="Excerpts"]');
  expect(list?.textContent).toBe("The effect held.Source Changed");

  vi.useFakeTimers();
  try {
    views = [];
    const deleted: WireSyncAction = {
      id: 2,
      batchId: null,
      modelName: "excerpt",
      modelId: kept.id,
      action: "U",
      data: null,
      actor: "user",
      actorReason: null,
      createdAt: 0,
    };
    await act(async () => {
      bridge.emit("onSyncAction", deleted);
      await vi.advanceTimersByTimeAsync(500);
    });
  } finally {
    vi.useRealTimers();
  }
  expect(host.querySelector('[aria-label="Excerpts"]')).toBeNull();
});

function callsTo(name: string) {
  return queryCalls().filter(([called]) => called === name);
}

function stars() {
  return host.querySelectorAll('[role="radiogroup"] [data-filled]').length;
}

function emitTagged(id: string) {
  bridge.emit("onSyncAction", {
    id: 1,
    batchId: null,
    modelName: "save",
    modelId: id,
    action: "U",
    data: { tags: ["Fresh"] },
    actor: "user",
    actorReason: null,
    createdAt: 0,
  });
}

describe("a selection too large to load", () => {
  const ids = Array.from({ length: 600 }, (_, index) => `large-${index}`);
  let summary: SelectionSummary;

  function serveLibrary() {
    summary = {
      count: 600,
      notes: "",
      rating: 0,
      favorite: true,
      size: 3072,
      tags: [
        { name: "Everywhere", count: 600 },
        { name: "Some", count: 20 },
      ],
    };
    bridge.use({
      query: {
        "saves.selectionSummary": ({ ids: asked }) => ({
          ...summary,
          count: asked.length,
        }),
        "saves.getMany": ({ ids: asked }) =>
          asked.map((id) => wireSave({ id, title: id })),
      },
    });
  }

  async function open() {
    serveLibrary();
    await act(async () =>
      root.render(<SaveInspector saveId="large-0" saveIds={ids} />),
    );
  }

  it("shows its totals after loading only the Saves the previews need", async () => {
    await open();
    expect(host.textContent).toContain("600 items selected");
    expect(host.textContent).toContain("TagsEverywhereSome20/600");
    expect(host.textContent).toContain("3 KiB");
    expect(host.querySelectorAll("figure")).toHaveLength(4);
    expect(callsTo("saves.getMany")).toEqual([
      ["saves.getMany", { ids: ids.slice(0, 250) }],
    ]);
  });

  it("shows a new rating at once and puts it back when the edit fails", async () => {
    await open();
    const edit = Promise.withResolvers<never>();
    bridge.use({ query: { "saves.bulkEdit": () => edit.promise } });
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="3 Stars"]')?.click(),
    );
    expect(callsTo("saves.bulkEdit")).toHaveLength(1);
    expect(stars()).toBe(3);
    await act(async () => edit.reject(new Error("Disk full")));
    expect(stars()).toBe(0);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("reads the totals again once after many selected Saves change", async () => {
    vi.useFakeTimers();
    try {
      await open();
      const before = callsTo("saves.selectionSummary").length;
      summary = { ...summary, tags: [{ name: "Fresh", count: 600 }] };
      await act(async () => {
        emitTagged("elsewhere");
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(callsTo("saves.selectionSummary")).toHaveLength(before);
      await act(async () => {
        for (const id of ids) emitTagged(id);
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(callsTo("saves.selectionSummary")).toHaveLength(before + 1);
      expect(host.textContent).toContain("TagsFresh");
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks the Library before deciding whether Favorite adds or removes", async () => {
    await open();
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Favorite"]')?.click(),
    );
    expect(callsTo("saves.bulkEdit").at(-1)?.[1]).toMatchObject({
      operation: { kind: "favorite", favorite: true },
    });
    pool.clear();
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Favorite"]')?.click(),
    );
    expect(callsTo("saves.bulkEdit").at(-1)?.[1]).toMatchObject({
      operation: { kind: "favorite", favorite: false },
    });
  });
});
