import "@pond/theme/motion.css";
import { TEXT_SIZE_DEFAULT, textSizeScale } from "@pond/schema/db";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, userEvent } from "vitest/browser";
import { saveFolderPresentation } from "@/features/library/state/folder-presentation";
import { folders } from "@/features/library/state/folders";
import { getLibraryNav } from "@/features/library/state/library-chrome";
import { getViewState } from "@/features/library/state/view-store";
import { libraryScopedKey } from "@/shared/lib/library-scope";
import { patchPrefsSection } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { createFolderSidebarHarness, folder } from "../test-harness";
import { FOLDER_ROW_SLOT } from "./use-virtual-window";

async function movePointerAway() {
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: Math.max(0, window.innerWidth - 1),
    y: Math.max(0, window.innerHeight - 1),
  });
}

function isHTMLElement(element: Element | null): element is HTMLElement {
  return element?.namespaceURI === "http://www.w3.org/1999/xhtml";
}

function clearFocus() {
  const active = document.activeElement;
  if (isHTMLElement(active)) {
    active.blur();
  }
}

async function tabTo(element: HTMLElement) {
  const focusable = [
    ...document.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ].filter(
    (candidate) =>
      !candidate.closest("[inert]") && candidate.getClientRects().length > 0,
  );
  const index = focusable.indexOf(element);
  const previous = index > 0 ? focusable[index - 1] : undefined;
  if (!previous) {
    throw new Error("Missing keyboard focus predecessor");
  }
  await act(async () => previous.focus());
  await act(async () => userEvent.tab());
  expect(document.activeElement).toBe(element);
}

function pointer(type: string, clientY: number) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    cancelable: true,
    clientX: 20,
    clientY,
  });
  Object.defineProperties(event, {
    isPrimary: { value: true },
    pointerId: { value: 1 },
    pointerType: { value: "mouse" },
  });
  return event;
}

/**
 * dnd-kit swallows document clicks for a moment after a drop, to eat the
 * click a real pointerup makes. Waits until a click reaches its target again
 * so the next test's clicks aren't lost.
 */
async function clicksReachTargets(): Promise<void> {
  const probe = document.createElement("button");
  let reached = false;
  probe.addEventListener("click", () => {
    reached = true;
  });
  document.body.append(probe);
  try {
    await vi.waitFor(() => {
      probe.click();
      expect(reached).toBe(true);
    });
  } finally {
    probe.remove();
  }
}

function option(label: string) {
  const button = document.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!button) {
    throw new Error(`Missing customization option: ${label}`);
  }
  return button;
}

function row(label: string) {
  return [...document.querySelectorAll("button")].find((node) =>
    node.textContent?.startsWith(label),
  );
}

function sortedLabels(root: ParentNode, rowLabel: (node: Element) => string) {
  return [...root.querySelectorAll("button")].flatMap((button) => {
    const label = rowLabel(button);
    return label === "Alpha" || label === "Zulu" ? [label] : [];
  });
}

function sortableRow(button: HTMLElement): HTMLElement {
  const row = button.closest<HTMLElement>("[data-folder-sortable]");
  if (!row) throw new Error("Missing sortable folder row");
  return row;
}

function liveSortableRow(id: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>("[data-folder-sortable]")].find(
      (row) => row.dataset.folderSortable === id,
    ) ?? null
  );
}

function folderAnimation(element: HTMLElement, id: string): Animation {
  const animation = element
    .getAnimations()
    .find((candidate) => candidate.id === id);
  if (!animation) throw new Error(`Missing folder animation: ${id}`);
  return animation;
}

function advanceFolderMotion(time: number): void {
  for (const animation of document.getAnimations()) {
    if (animation.id.startsWith("pond-folder-row-")) {
      animation.currentTime = time;
    }
  }
}

function exitClone(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-folder-exit-clone="${id}"]`,
  );
}

/** The vertical span a folder row or exit snapshot paints, after its clip. */
function paintedSpan(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const clip = getComputedStyle(element).clipPath;
  const bottom = /100% (-?[\d.]+)%, 0%/u.exec(clip)?.[1];
  if (clip !== "none" && bottom === undefined) {
    throw new Error(`Unexpected folder row clip: ${clip}`);
  }
  const shown = Math.min(1, Number(bottom ?? 100) / 100);
  return {
    bottom: rect.top + rect.height * shown,
    id:
      element.dataset.folderSortable ??
      `${element.dataset.folderExitClone} (exiting)`,
    top: rect.top,
  };
}

/** Pairs of folder rows that draw over each other right now. */
function overlappingRows(): Array<string> {
  const spans = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-folder-sortable], [data-folder-exit-clone]",
    ),
  ]
    .flatMap((element) => {
      const span = paintedSpan(element);
      return span.bottom - span.top > 0.5 ? [span] : [];
    })
    .toSorted((a, b) => a.top - b.top);
  return spans.flatMap((span, index) => {
    const next = spans[index + 1];
    return next && span.bottom - next.top > 0.5
      ? [`${span.id} over ${next.id}`]
      : [];
  });
}

function expectNoOverlapThroughMotion(): void {
  for (const time of [0, 15, 40, 75, 110, 145]) {
    advanceFolderMotion(time);
    expect(overlappingRows(), `at ${time}ms`).toEqual([]);
  }
}

/** Resolves once the next frame has painted, so scroll events and resize observers have run. */
async function framePainted(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve));
  });
}

function folderScroller(): HTMLElement {
  const scroller = document
    .querySelector('[role="tree"][aria-label="Folders"]')
    ?.closest<HTMLElement>("[data-scroll-fade]");
  if (!scroller) throw new Error("Missing folder scroller");
  return scroller;
}

function rowTop(id: string): number {
  const element = liveSortableRow(id);
  if (!element) throw new Error(`Missing folder row: ${id}`);
  return element.getBoundingClientRect().top;
}

function pauseFolderMotion(): void {
  for (const animation of document.getAnimations()) {
    if (animation.id.startsWith("pond-folder-row-")) animation.pause();
  }
}

/**
 * Stops the page's animation clock, so an animation a toggle starts holds its first frame until the test steps it.
 * @remarks Pausing once `act` returns is too late on a slow machine: the rows have already moved, and a list that shrinks past a whole pixel clamps the scroll by 1px.
 */
async function holdAnimationClock(): Promise<void> {
  await cdp().send("Animation.enable");
  await cdp().send("Animation.setPlaybackRate", { playbackRate: 0 });
}

async function releaseAnimationClock(): Promise<void> {
  await cdp().send("Animation.setPlaybackRate", { playbackRate: 1 });
  await cdp().send("Animation.disable");
}

/** Long enough that a slow machine never finishes an animation before the test steps it. */
const HELD_DURATION_MS = 60_000;

/** Row positions at each painted frame of a toggle, from where the rows stood before it until they settle. */
async function traceToggle(
  ids: ReadonlyArray<string>,
  toggle: () => void,
): Promise<Array<Array<number>>> {
  const frames = [ids.map(rowTop)];
  await act(async () => toggle());
  pauseFolderMotion();
  for (const progress of [0, 0.15, 0.3, 0.5, 0.7, 0.85, 0.99]) {
    advanceFolderMotion(progress * HELD_DURATION_MS);
    await framePainted();
    frames.push(ids.map(rowTop));
  }
  for (const animation of document.getAnimations()) {
    if (animation.id.startsWith("pond-folder-row-")) animation.finish();
  }
  /** Outlasts the eased scroll clamp, which would show up here if it ran after the rows. */
  for (const end = performance.now() + 300; performance.now() < end;) {
    await framePainted();
    frames.push(ids.map(rowTop));
  }
  return frames;
}

function expectOneWay(
  frames: ReadonlyArray<ReadonlyArray<number>>,
  column: number,
  direction: 1 | -1,
): void {
  const tops = frames.map((frame) => frame[column] ?? Number.NaN);
  const backwards = tops.filter(
    (top, index) =>
      index > 0 && (top - (tops[index - 1] ?? Number.NaN)) * direction < -1,
  );
  expect(backwards, `row ${column}: ${tops.join(", ")}`).toEqual([]);
}

async function settleSidebarLayout(harness: {
  button: (label: string) => HTMLElement;
}): Promise<void> {
  await vi.waitFor(() => {
    harness.button("New Smart Folder");
  });
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

async function mountOverflowing(
  harness: ReturnType<typeof createFolderSidebarHarness>,
  above: number,
  fromBottom: number,
  below = 6,
): Promise<HTMLElement> {
  harness.set({
    folders: [
      ...Array.from({ length: above }, (_, index) => folder(`Above ${index}`)),
      folder("Travel"),
      folder("Europe", "Travel"),
      ...Array.from({ length: 4 }, (_, index) =>
        folder(`City ${index}`, "Europe"),
      ),
      folder("Tickets", "Travel"),
      folder("Work"),
      ...Array.from({ length: 3 }, (_, index) =>
        folder(`Job ${index}`, "Work"),
      ),
      ...Array.from({ length: below }, (_, index) => folder(`Below ${index}`)),
    ],
  });
  await folders.refresh();
  harness.host.style.display = "flex";
  harness.host.style.height = "560px";
  harness.host.style.overflow = "hidden";
  document.documentElement.style.setProperty(
    "--ds-duration-snap",
    `${HELD_DURATION_MS}ms`,
  );
  await harness.mount();
  await settleSidebarLayout(harness);
  const scroller = folderScroller();
  scroller.scrollTop =
    scroller.scrollHeight - scroller.clientHeight - fromBottom;
  await framePainted();
  await framePainted();
  expect(scroller.scrollTop).toBeGreaterThan(0);
  return scroller;
}

describe("folder sidebar tree", () => {
  const harness = createFolderSidebarHarness();

  beforeEach(() => harness.setup());
  afterEach(() => {
    document.documentElement.removeAttribute("data-reduce-motion");
    document.documentElement.style.removeProperty("--ds-duration-snap");
    document.documentElement.style.removeProperty("--ds-duration-medium");
    document.documentElement.style.removeProperty("--ds-text-row-scale");
    return harness.cleanup();
  });

  it("starts inline naming from the shared folder state", async () => {
    harness.set({ folders: [folder("Untitled")] });
    await folders.refresh();
    await harness.mount();
    await act(async () => folders.startEditing("Untitled"));
    const input = harness.host.querySelector<HTMLInputElement>(
      'input[aria-label="Folder name"]',
    );
    expect(input?.value).toBe("Untitled");
    expect(input?.selectionStart).toBe(0);
    expect(input?.selectionEnd).toBe("Untitled".length);
  });

  it("selects folder ranges, browses their union, and preserves a batch context menu", async () => {
    harness.set({
      folders: [folder("Alpha"), folder("Beta"), folder("Charlie")],
    });
    await folders.refresh();
    await harness.mount();
    await act(async () => harness.button("Alpha").click());
    await act(async () =>
      harness
        .button("Charlie")
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, shiftKey: true }),
        ),
    );
    expect(
      [
        ...harness.host.querySelectorAll(
          '[role="treeitem"][aria-selected="true"]',
        ),
      ].map((row) => row.getAttribute("data-tree-id")),
    ).toEqual(["Alpha", "Beta", "Charlie"]);
    expect(
      harness.host.querySelectorAll('[role="treeitem"][aria-current="page"]'),
    ).toHaveLength(0);
    expect(getViewState().query.rules).toEqual([
      {
        field: "folder",
        operator: "some",
        value: ["Alpha", "Beta", "Charlie"],
      },
    ]);
    await act(async () =>
      harness.button("Beta").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
        }),
      ),
    );
    expect(harness.menuItem("Move 3 Folders To")).toBeDefined();
    expect(harness.menuItem("Batch Rename Folders")).toBeDefined();
  });

  it("supports ranges and bulk context operations in Quick Access", async () => {
    harness.set({ folders: [folder("Quick Alpha"), folder("Quick Beta")] });
    await folders.refresh();
    await saveFolderPresentation("Quick Alpha", { quickAccess: true });
    await saveFolderPresentation("Quick Beta", { quickAccess: true });
    await harness.mount();
    await act(async () => harness.button("Quick Alpha").click());
    await act(async () =>
      harness
        .button("Quick Beta")
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, shiftKey: true }),
        ),
    );
    const quickTree = harness.host.querySelector(
      '[role="tree"][aria-label="Quick Access"]',
    );
    expect(quickTree?.querySelectorAll('[aria-selected="true"]')).toHaveLength(
      2,
    );
    await act(async () =>
      harness.button("Quick Alpha").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
        }),
      ),
    );
    expect(harness.menuItem("Open 2 Selected Items")).toBeDefined();
  });

  it("keeps collapsed folder content out of the keyboard tree", async () => {
    harness.set({ folders: [folder("Alpha")] });
    await folders.refresh();
    await harness.mount();
    await act(async () => harness.button("Folders").click());
    const tree = harness.host.querySelector(
      '[role="tree"][aria-label="Folders"]',
    );
    expect(tree?.hasAttribute("inert")).toBe(true);
    expect(tree?.getAttribute("aria-hidden")).toBe("true");
  });

  it("opens a searchable folder context menu with Eagle operations", async () => {
    harness.set({ folders: [folder("Shots")] });
    await folders.refresh();
    await harness.mount();
    await act(async () => {
      harness.button("Shots").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    const items = [...document.querySelectorAll('[role="menuitem"]')].map(
      (node) => node.textContent?.trim() ?? "",
    );
    for (const label of [
      "New Folder",
      "New Subfolder",
      "Move To",
      "Rename",
      "Set Auto-Tag",
      "Duplicate",
      "Export",
      "Add to Other Library",
      "Customize Folder",
      "Remove Folder",
    ]) {
      expect(items.some((item) => item.includes(label))).toBe(true);
    }
    expect(items.some((item) => item === "Delete")).toBe(false);
    expect(document.body.textContent).toContain("Quick Access");
    expect(items.some((item) => item.includes("Sort By"))).toBe(true);
    expect(items.some((item) => item.includes("Icon"))).toBe(true);
    expect(items.some((item) => item.includes("Color"))).toBe(true);
    expect(
      document.querySelector('[aria-label="Search folder operations"]'),
    ).not.toBeNull();
  });

  it("opens the shared visibility menu from a built-in row", async () => {
    await harness.mount();
    await act(async () => {
      harness.button("Uncategorized").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    for (const label of ["Visibility", "Badge", "Customize Sidebar"]) {
      expect(harness.menuItem(label)).toBeDefined();
    }
  });

  it("makes visible built-in destinations directly sortable", async () => {
    await harness.mount();
    expect(
      [...harness.host.querySelectorAll("[data-sidebar-sortable]")].map((row) =>
        row.getAttribute("data-sidebar-sortable"),
      ),
    ).toEqual([
      "all",
      "uncategorized",
      "untagged",
      "recentlyAdded",
      "recentlyUsed",
      "random",
      "splitPosts",
      "notes",
      "trash",
    ]);
  });

  it("hands a dropped sidebar row to its new layout without snap-back motion", async () => {
    await harness.mount();
    const [first, , , fourth] = [
      ...harness.host.querySelectorAll<HTMLElement>("[data-sidebar-sortable]"),
    ].map((row) => row.getBoundingClientRect());
    if (!first || !fourth) {
      throw new Error("Expected sortable sidebar rows");
    }
    const start = first.top + first.height / 2;
    const end = fourth.top + fourth.height / 2;
    const shift = fourth.top + fourth.height - (first.top + first.height);
    const all = harness.button("All");
    const allRow = all.closest<HTMLElement>("[data-sidebar-sortable]");
    if (!allRow) {
      throw new Error("Expected the All row to be sortable");
    }
    const transitions: Array<string> = [];
    const observer = new MutationObserver(() => {
      transitions.push(allRow.style.transition);
    });
    observer.observe(allRow, {
      attributes: true,
      attributeFilter: ["style"],
    });

    await act(async () => {
      all.dispatchEvent(pointer("pointerdown", start));
    });
    await act(async () => {
      document.dispatchEvent(pointer("pointermove", start + 10));
    });
    expect(allRow?.hasAttribute("data-dragging")).toBe(true);
    await act(async () => {
      document.dispatchEvent(pointer("pointermove", end));
    });
    expect(allRow?.style.transform).toContain(`${shift}px`);
    await act(async () => {
      document.dispatchEvent(pointer("pointerup", end));
    });
    observer.disconnect();

    expect(
      [...harness.host.querySelectorAll("[data-sidebar-sortable]")].map((row) =>
        row.getAttribute("data-sidebar-sortable"),
      ),
    ).toEqual([
      "uncategorized",
      "untagged",
      "recentlyAdded",
      "all",
      "recentlyUsed",
      "random",
      "splitPosts",
      "notes",
      "trash",
    ]);
    // Chromium serializes dnd-kit's "transform 0ms linear" without the zero duration.
    const instant = document.createElement("div").style;
    instant.transition = "transform 0ms linear";
    expect(transitions).toContain(instant.transition);
    await clicksReachTargets();
  });

  it("opens Quick Access folder operations from its row", async () => {
    harness.set({ folders: [folder("Shots")] });
    await folders.refresh();
    await saveFolderPresentation("Shots", {
      quickAccess: true,
      quickAccessOrder: 0,
    });
    await harness.mount();
    const rows = [...harness.host.querySelectorAll("button")].filter(
      (button) => button.textContent?.replace(/[\d,]+$/, "").trim() === "Shots",
    );
    const quickRow = rows[0];
    if (!quickRow) {
      throw new Error("Missing Quick Access folder");
    }
    await act(async () => {
      quickRow.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    expect(harness.menuItem("Remove from Quick Access")).toBeDefined();
    expect(harness.menuItem("Move Up")).toBeDefined();
    expect(harness.menuItem("Move Down")).toBeDefined();
    await saveFolderPresentation("Shots", { quickAccess: false });
  });

  it("opens Recently Used and Random destinations", async () => {
    const router = await harness.mount();
    await act(async () => harness.button("Recently Used").click());
    expect(router.state.location.pathname).toBe("/recents");
    expect(getLibraryNav()).toEqual({ kind: "recents" });
    await act(async () => harness.button("Random").click());
    expect(router.state.location.pathname).toBe("/random");
    expect(getLibraryNav()).toEqual({ kind: "random" });
  });

  it("opens folder customization in a dialog", async () => {
    harness.set({ folders: [folder("Shots")] });
    await folders.refresh();
    await harness.mount();
    await act(async () => {
      harness.button("Shots").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    await act(async () => harness.menuItem("Customize Folder").click());
    // The searchable context menu is also a dialog, mounted while it animates out.
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][data-open]',
    );
    if (!dialog) {
      throw new Error("Missing customization dialog");
    }
    expect(dialog.getAttribute("aria-label")).toBe("Customize Folder");

    await act(async () => option("Icon and Color").click());
    expect(
      document.querySelector(
        'button[aria-label="Folder"][aria-pressed="true"]',
      ),
    ).not.toBeNull();
    await act(async () => option("Album").click());
    await act(async () => option("Pink").click());
    const description = dialog.querySelector("textarea");
    if (!description) {
      throw new Error("Missing folder description");
    }
    expect(dialog.querySelector('input[type="url"]')).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(description, "Reference material");
      description.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    await act(async () =>
      [...dialog.querySelectorAll("button")]
        .find((candidate) => candidate.textContent?.trim() === "Save")
        ?.click(),
    );

    expect(window.pond.query).toHaveBeenCalledWith("folders.setColor", {
      id: "Shots",
      color: "pink",
    });
    expect(window.pond.query).toHaveBeenCalledWith(
      "settings.setPrefs",
      expect.objectContaining({
        folderViews: expect.objectContaining({
          Shots: expect.objectContaining({ icon: "album" }),
        }),
      }),
    );
    expect(window.pond.query).toHaveBeenCalledWith("folders.metadata.set", {
      folderId: "Shots",
      description: "Reference material",
      externalLink: "https://example.com/project",
    });
  });

  it("sorts the folder list from the Folders group header menu", async () => {
    harness.set({ folders: [folder("Zulu"), folder("Alpha")] });
    await folders.refresh();
    await harness.mount();

    expect(
      sortedLabels(harness.host, (node) => harness.rowLabel(node)),
    ).toEqual(["Zulu", "Alpha"]);

    await act(async () => {
      harness.button("Folders").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    expect(harness.menuItem("Sort By")).toBeDefined();
    await act(async () => harness.menuItem("Sort By").click());
    await act(async () => harness.menuItem("Title").click());

    expect(
      sortedLabels(harness.host, (node) => harness.rowLabel(node)),
    ).toEqual(["Alpha", "Zulu"]);
    expect(localStorage.getItem("pond:folder-list-sort")).toBe("title");
  });

  it("opens the removal confirmation and deletes the folder", async () => {
    harness.set({ folders: [folder("Shots")] });
    await folders.refresh();
    await harness.mount();
    await act(async () => {
      harness.button("Shots").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    await act(async () => harness.menuItem("Remove Folder").click());
    const checkbox = await vi.waitFor(() => {
      const node = document.querySelector<HTMLElement>('[role="checkbox"]');
      if (!node) {
        throw new Error("Missing Trash checkbox");
      }
      return node;
    });
    await act(async () => checkbox.click());
    const remove = [...document.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Remove",
    );
    expect(remove).toBeDefined();
    await act(async () => remove?.click());
    expect(window.pond.query).toHaveBeenCalledWith("folders.delete", {
      id: "Shots",
      trashContainedSaves: true,
    });
  });

  it("places folder carets beside the folder icon and collapses nested rows", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Tickets", "Travel"),
        folder("Receipts", "Travel"),
      ],
    });
    await folders.refresh();
    await harness.mount();
    const toggle = harness.iconButton("Collapse Travel");
    const expandedCaret = toggle.querySelector("svg");
    if (!expandedCaret) {
      throw new Error("Missing expanded disclosure caret");
    }
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(getComputedStyle(expandedCaret).transform).not.toBe("none");
    expect(harness.button("Travel").contains(toggle)).toBe(false);
    expect(harness.button("Tickets")).toBeDefined();
    expect(harness.button("Receipts")).toBeDefined();
    expect(() => harness.iconButton("Collapse Tickets")).toThrow(
      "Missing icon button: Collapse Tickets",
    );
    const navigation = getLibraryNav();
    await act(async () => toggle.click());
    const collapsedToggle = harness.iconButton("Expand Travel");
    const collapsedCaret = collapsedToggle.querySelector("svg");
    if (!collapsedCaret) {
      throw new Error("Missing collapsed disclosure caret");
    }
    expect(collapsedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(getLibraryNav()).toEqual(navigation);
    await vi.waitFor(() => {
      expect(getComputedStyle(collapsedCaret).transform).toBe("none");
    });
    expect(() => harness.button("Tickets")).toThrow(
      "Missing sidebar button: Tickets",
    );
    expect(() => harness.button("Receipts")).toThrow(
      "Missing sidebar button: Receipts",
    );
  });

  it("glides rows aside while child rows emerge on expansion", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Tickets", "Travel"),
        folder("Receipts", "Travel"),
        folder("Zulu"),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel"]),
    );
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);
    const parent = sortableRow(harness.button("Travel"));
    const zulu = sortableRow(harness.button("Zulu"));
    const parentBottom = parent.getBoundingClientRect().bottom;
    const zuluBefore = zulu.getBoundingClientRect().top;

    await act(async () => harness.iconButton("Expand Travel").click());

    const zuluAfter = sortableRow(harness.button("Zulu"));
    expect(
      Math.abs(zuluAfter.getBoundingClientRect().top - zuluBefore),
    ).toBeLessThan(1);
    folderAnimation(zuluAfter, "pond-folder-row-move");
    const tickets = sortableRow(harness.button("Tickets"));
    expect(
      Math.abs(tickets.getBoundingClientRect().top - parentBottom),
    ).toBeLessThan(1);
    folderAnimation(tickets, "pond-folder-row-enter");

    await vi.waitFor(() => {
      expect(
        Math.abs(
          sortableRow(harness.button("Zulu")).getBoundingClientRect().top -
            (zuluBefore + 2 * FOLDER_ROW_SLOT),
        ),
      ).toBeLessThan(1);
    });
  });

  it("keeps visible rows moving when a large expansion crosses the virtual window", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        ...Array.from({ length: 12 }, (_, index) =>
          folder(`Ticket ${index}`, "Travel"),
        ),
        ...Array.from({ length: 64 }, (_, index) => folder(`Below ${index}`)),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel"]),
    );
    await folders.refresh();
    harness.host.style.display = "flex";
    harness.host.style.height = "560px";
    harness.host.style.overflow = "hidden";
    await harness.mount();
    await settleSidebarLayout(harness);
    const tree = document.querySelector<HTMLElement>(
      '[role="tree"][aria-label="Folders"]',
    );
    const scroller = tree?.closest<HTMLElement>("[data-scroll-fade]");
    if (!tree || !scroller) throw new Error("Missing virtualized folder tree");
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    const scrollerRect = scroller.getBoundingClientRect();
    const parentTop = sortableRow(
      harness.button("Travel"),
    ).getBoundingClientRect().top;
    const mountedRows = [
      ...tree.querySelectorAll<HTMLElement>("[data-folder-sortable]"),
    ];
    expect(mountedRows.length).toBeLessThan(65);
    const visibleBelow = mountedRows.filter((row) => {
      const rect = row.getBoundingClientRect();
      return (
        rect.top > parentTop &&
        rect.bottom > scrollerRect.top &&
        rect.top < scrollerRect.bottom
      );
    });
    expect(visibleBelow.length).toBeGreaterThan(1);

    await act(async () => harness.iconButton("Expand Travel").click());

    for (const row of visibleBelow) {
      const id = row.dataset.folderSortable;
      if (!id) throw new Error("Missing folder row id");
      const live = liveSortableRow(id);
      if (!live)
        throw new Error(`Folder row unmounted during expansion: ${id}`);
      folderAnimation(live, "pond-folder-row-move");
    }
  });

  it.each([11, 18])(
    "sizes the list to its rows at Text Size %i",
    async (textSize) => {
      const count = 200;
      harness.set({
        folders: Array.from({ length: count }, (_, index) =>
          folder(`Folder ${index}`),
        ),
      });
      await folders.refresh();
      harness.host.style.display = "flex";
      harness.host.style.height = "560px";
      harness.host.style.overflow = "hidden";
      document.documentElement.style.setProperty(
        "--ds-text-row-scale",
        String(textSizeScale(textSize)),
      );
      await harness.mount();
      await act(async () => patchPrefsSection("window", { textSize }));
      await settleSidebarLayout(harness);

      const scroller = folderScroller();
      scroller.scrollTop = scroller.scrollHeight;
      const lastId = `Folder ${count - 1}`;
      await vi.waitFor(() => expect(liveSortableRow(lastId)).not.toBeNull());
      const last = liveSortableRow(lastId)?.getBoundingClientRect();
      const tree = document.querySelector(
        '[role="tree"][aria-label="Folders"]',
      );
      if (!last || !tree) throw new Error("Missing folder list");

      const list = tree.getBoundingClientRect();
      expect(Math.abs(last.bottom - list.bottom)).toBeLessThan(2);
      expect(Math.abs(list.height - count * last.height)).toBeLessThan(8);
      /** The prefs store outlives the harness, so later tests would inherit this size. */
      await act(async () =>
        patchPrefsSection("window", { textSize: TEXT_SIZE_DEFAULT }),
      );
    },
  );

  it("keeps the mounted rows bounded when a large branch expands", async () => {
    harness.set({
      folders: [
        folder("Archive"),
        ...Array.from({ length: 400 }, (_, index) =>
          folder(`Record ${index}`, "Archive"),
        ),
        ...Array.from({ length: 40 }, (_, index) => folder(`After ${index}`)),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Archive"]),
    );
    await folders.refresh();
    harness.host.style.display = "flex";
    harness.host.style.height = "560px";
    harness.host.style.overflow = "hidden";
    await harness.mount();
    await settleSidebarLayout(harness);
    const tree = document.querySelector<HTMLElement>(
      '[role="tree"][aria-label="Folders"]',
    );
    if (!tree) throw new Error("Missing folder tree");
    const mountedBefore = tree.querySelectorAll<HTMLElement>(
      "[data-folder-sortable]",
    );
    const below = [...mountedBefore].flatMap((row) => {
      const id = row.dataset.folderSortable;
      return id?.startsWith("After") ? [id] : [];
    });
    expect(below.length).toBeGreaterThan(1);

    await act(async () => harness.iconButton("Expand Archive").click());

    expect(
      tree.querySelectorAll("[data-folder-sortable]").length,
    ).toBeLessThanOrEqual(mountedBefore.length * 2);
    for (const id of below) {
      if (liveSortableRow(id)) continue;
      const clone = exitClone(id);
      if (!clone) throw new Error(`Row teleported out of view: ${id}`);
      expect(clone.hasAttribute("inert")).toBe(true);
      folderAnimation(clone, "pond-folder-row-exit");
    }
    expect(document.querySelectorAll("[data-folder-pushed]").length).toBe(
      below.length,
    );

    advanceFolderMotion(1000);
    await vi.waitFor(() => {
      expect(document.querySelectorAll("[data-folder-pushed]")).toHaveLength(0);
    });
  });

  it("animates nested descendants as one branch", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Europe", "Travel"),
        folder("Journal", "Europe"),
        folder("Zulu"),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel"]),
    );
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);

    await act(async () => harness.iconButton("Expand Travel").click());

    folderAnimation(
      sortableRow(harness.button("Europe")),
      "pond-folder-row-enter",
    );
    folderAnimation(
      sortableRow(harness.button("Journal")),
      "pond-folder-row-enter",
    );
    folderAnimation(
      sortableRow(harness.button("Zulu")),
      "pond-folder-row-move",
    );
  });

  it("collapses child rows through inert snapshots while rows below glide up", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Tickets", "Travel"),
        folder("Receipts", "Travel"),
        folder("Zulu"),
      ],
    });
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);
    const zulu = sortableRow(harness.button("Zulu"));
    const ticketsBefore = sortableRow(
      harness.button("Tickets"),
    ).getBoundingClientRect().top;
    const zuluBefore = zulu.getBoundingClientRect().top;

    await act(async () => harness.iconButton("Collapse Travel").click());

    expect(() => harness.button("Tickets")).toThrow(
      "Missing sidebar button: Tickets",
    );
    const zuluAfter = sortableRow(harness.button("Zulu"));
    expect(
      Math.abs(zuluAfter.getBoundingClientRect().top - zuluBefore),
    ).toBeLessThan(1);
    folderAnimation(zuluAfter, "pond-folder-row-move");
    const clone = exitClone("Tickets");
    if (!clone) throw new Error("Missing Tickets exit snapshot");
    expect(clone.getAttribute("aria-hidden")).toBe("true");
    expect(clone.hasAttribute("inert")).toBe(true);
    // The app's reset positions every element, so an unstyled layer would sit below the list.
    const layer = clone.parentElement;
    if (!layer) throw new Error("Missing exit layer");
    expect(getComputedStyle(layer).position).toBe("absolute");
    expect(
      Math.abs(clone.getBoundingClientRect().top - ticketsBefore),
    ).toBeLessThan(1);
    folderAnimation(clone, "pond-folder-row-exit");

    await vi.waitFor(() => {
      expect(exitClone("Tickets")).toBeNull();
      expect(
        Math.abs(
          sortableRow(harness.button("Zulu")).getBoundingClientRect().top -
            (zuluBefore - 2 * FOLDER_ROW_SLOT),
        ),
      ).toBeLessThan(1);
    });
  });

  it.each([
    { position: "above another folder", after: [folder("Zulu")] },
    { position: "at the end of the list", after: [] },
  ])(
    "never draws rows over each other while toggling a folder $position",
    async ({ after }) => {
      harness.set({
        folders: [
          folder("Travel"),
          ...Array.from({ length: 7 }, (_, index) =>
            folder(`Ticket ${index}`, "Travel"),
          ),
          ...after,
        ],
      });
      localStorage.setItem(
        libraryScopedKey("pond:collapsed-folders"),
        JSON.stringify(["Travel"]),
      );
      await folders.refresh();
      await harness.mount();
      await settleSidebarLayout(harness);

      await act(async () => harness.iconButton("Expand Travel").click());
      for (let index = 0; index < 7; index++) {
        folderAnimation(
          sortableRow(harness.button(`Ticket ${index}`)),
          "pond-folder-row-enter",
        );
      }
      expect(document.querySelectorAll("[data-folder-pushed]")).toHaveLength(0);
      expectNoOverlapThroughMotion();
      advanceFolderMotion(60);
      await act(async () => harness.iconButton("Collapse Travel").click());
      expectNoOverlapThroughMotion();
      advanceFolderMotion(60);
      await act(async () => harness.iconButton("Expand Travel").click());
      expectNoOverlapThroughMotion();
    },
  );

  it("never draws rows over each other when a second folder is toggled mid-animation", async () => {
    harness.set({
      folders: [
        folder("Alpha"),
        folder("Alpha One", "Alpha"),
        folder("Alpha Two", "Alpha"),
        folder("Travel"),
        folder("Tickets", "Travel"),
        folder("Receipts", "Travel"),
        folder("Zulu"),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Alpha", "Travel"]),
    );
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);

    await act(async () => harness.iconButton("Expand Travel").click());
    advanceFolderMotion(60);
    await act(async () => harness.iconButton("Expand Alpha").click());
    expectNoOverlapThroughMotion();
    advanceFolderMotion(60);
    await act(async () => harness.iconButton("Collapse Travel").click());
    expectNoOverlapThroughMotion();
    advanceFolderMotion(60);
    await act(async () => harness.iconButton("Collapse Alpha").click());
    expectNoOverlapThroughMotion();
  });

  it("runs at full length when the duration token is minified to seconds", async () => {
    document.documentElement.style.setProperty("--ds-duration-snap", ".15s");
    harness.set({ folders: [folder("Travel"), folder("Tickets", "Travel")] });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel"]),
    );
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);

    await act(async () => harness.iconButton("Expand Travel").click());

    const enter = folderAnimation(
      sortableRow(harness.button("Tickets")),
      "pond-folder-row-enter",
    );
    expect(enter.effect?.getTiming().duration).toBe(150);
  });

  it("redirects expansion and collapse when toggled mid-animation", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Tickets", "Travel"),
        folder("Receipts", "Travel"),
        folder("Zulu"),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel"]),
    );
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);
    const zulu = sortableRow(harness.button("Zulu"));
    const zuluBefore = zulu.getBoundingClientRect().top;

    await act(async () => harness.iconButton("Expand Travel").click());
    advanceFolderMotion(60);
    await act(async () => harness.iconButton("Collapse Travel").click());
    advanceFolderMotion(60);
    await act(async () => harness.iconButton("Expand Travel").click());

    expect(exitClone("Tickets")).toBeNull();
    expect(harness.button("Tickets")).toBeDefined();
    await vi.waitFor(() => {
      expect(
        document.querySelectorAll("[data-folder-exit-clone]"),
      ).toHaveLength(0);
      expect(
        Math.abs(
          sortableRow(harness.button("Zulu")).getBoundingClientRect().top -
            (zuluBefore + 2 * FOLDER_ROW_SLOT),
        ),
      ).toBeLessThan(1);
    });
  });

  describe("while the list overflows", () => {
    it.each([
      { position: "the bottom", above: 20, fromBottom: 0, name: "Travel" },
      {
        position: "near the bottom",
        above: 20,
        fromBottom: 60,
        name: "Travel",
      },
      { position: "near the top", above: 2, fromBottom: 0, name: "Travel" },
      { position: "a nested folder", above: 20, fromBottom: 0, name: "Europe" },
      {
        position: "the end of the list",
        above: 20,
        fromBottom: 0,
        name: "Travel",
        below: 0,
      },
    ])(
      "moves every row one way when a folder toggles at $position",
      async ({ above, fromBottom, name, below }) => {
        const scroller = await mountOverflowing(
          harness,
          above,
          fromBottom,
          below,
        );
        const ids = [name, "Work"];

        const collapse = await traceToggle(ids, () =>
          harness.iconButton(`Collapse ${name}`).click(),
        );
        expectOneWay(collapse, 0, 1);
        expectOneWay(collapse, 1, -1);

        const scrollTop = scroller.scrollTop;
        const expand = await traceToggle(ids, () =>
          harness.iconButton(`Expand ${name}`).click(),
        );
        expect(scroller.scrollTop).toBe(scrollTop);
        expectOneWay(expand, 0, 1);
        expectOneWay(expand, 0, -1);
        expectOneWay(expand, 1, 1);
      },
    );

    it("continues from the painted rows when toggled again mid-animation", async () => {
      await mountOverflowing(harness, 20, 0);
      const ids = ["Above 19", "Travel", "Work", "Below 5"];
      await holdAnimationClock();
      try {
        for (const label of [
          "Collapse Travel",
          "Collapse Work",
          "Expand Travel",
          "Expand Work",
        ]) {
          const before = ids.map(rowTop);
          await act(async () => harness.iconButton(label).click());
          pauseFolderMotion();
          await framePainted();
          for (const [index, id] of ids.entries()) {
            expect(
              Math.abs(rowTop(id) - (before[index] ?? Number.NaN)),
              `${id} after ${label}`,
            ).toBeLessThan(1);
          }
          advanceFolderMotion(0.4 * HELD_DURATION_MS);
          await framePainted();
        }
      } finally {
        await releaseAnimationClock();
      }
    });

    it("settles at once when reduced motion is set", async () => {
      const scroller = await mountOverflowing(harness, 20, 0);
      document.documentElement.dataset.reduceMotion = "true";
      await act(async () => harness.iconButton("Collapse Travel").click());
      const settled = [rowTop("Travel"), rowTop("Work"), scroller.scrollTop];
      for (let frame = 0; frame < 20; frame++) {
        await framePainted();
        expect([rowTop("Travel"), rowTop("Work"), scroller.scrollTop]).toEqual(
          settled,
        );
      }
    });

    it("still eases the scroll when a folder collapses from the keyboard", async () => {
      const scroller = await mountOverflowing(harness, 20, 0);
      document.documentElement.style.setProperty(
        "--ds-duration-medium",
        `${HELD_DURATION_MS}ms`,
      );
      const before = scroller.scrollTop;
      const travel = harness.button("Travel");
      await act(async () => travel.focus({ preventScroll: true }));
      scroller.scrollTop = before;
      await framePainted();
      await act(async () => userEvent.keyboard("{ArrowLeft}"));
      expect(liveSortableRow("Europe")).toBeNull();
      await framePainted();
      const settled = before - 6 * FOLDER_ROW_SLOT;
      expect(scroller.scrollTop).toBeGreaterThan(settled);
      for (const animation of scroller.getAnimations({ subtree: true })) {
        animation.finish();
      }
      await vi.waitFor(() => expect(scroller.scrollTop).toBe(settled));
    });
  });

  it("uses opacity without positional movement when reduced motion is set", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Tickets", "Travel"),
        folder("Receipts", "Travel"),
        folder("Zulu"),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel"]),
    );
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);
    document.documentElement.dataset.reduceMotion = "true";
    const zulu = sortableRow(harness.button("Zulu"));
    const zuluBefore = zulu.getBoundingClientRect().top;

    await act(async () => harness.iconButton("Expand Travel").click());

    const zuluAfter = sortableRow(harness.button("Zulu"));
    expect(
      Math.abs(
        zuluAfter.getBoundingClientRect().top -
          (zuluBefore + 2 * FOLDER_ROW_SLOT),
      ),
    ).toBeLessThan(1);
    expect(
      zuluAfter
        .getAnimations()
        .some((animation) => animation.id === "pond-folder-row-move"),
    ).toBe(false);
    const tickets = sortableRow(harness.button("Tickets"));
    folderAnimation(tickets, "pond-folder-row-enter");
    expect(getComputedStyle(tickets).clipPath).toBe("none");

    await act(async () => harness.iconButton("Collapse Travel").click());
    expect(exitClone("Tickets")).toBeNull();
  });

  it("keeps keyboard-driven expansion instant", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Tickets", "Travel"),
        folder("Receipts", "Travel"),
        folder("Zulu"),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel"]),
    );
    await folders.refresh();
    await harness.mount();
    await settleSidebarLayout(harness);
    const row = harness.button("Travel");
    const zuluBefore = sortableRow(
      harness.button("Zulu"),
    ).getBoundingClientRect().top;
    row.focus();

    await act(async () => {
      row.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });

    expect(harness.button("Tickets")).toBeDefined();
    expect(
      Math.abs(
        sortableRow(harness.button("Zulu")).getBoundingClientRect().top -
          (zuluBefore + 2 * FOLDER_ROW_SLOT),
      ),
    ).toBeLessThan(1);
    expect(
      document
        .getAnimations()
        .some((animation) => animation.id.startsWith("pond-folder-row-")),
    ).toBe(false);
  });

  it("reveals the disclosure on row hover and keyboard focus without a second tab stop", async () => {
    harness.set({ folders: [folder("Travel"), folder("Tickets", "Travel")] });
    await folders.refresh();
    await harness.mount();
    clearFocus();
    await movePointerAway();
    const row = harness.button("Travel");
    const toggle = harness.iconButton("Collapse Travel");
    const icon = row.querySelector("svg");
    if (!icon?.parentElement) {
      throw new Error("Missing folder artwork");
    }
    const artwork = icon.parentElement;
    expect(toggle.tabIndex).toBe(-1);
    expect(getComputedStyle(toggle).opacity).toBe("0");
    expect(getComputedStyle(artwork).opacity).toBe("1");

    await userEvent.hover(row);
    await vi.waitFor(() => {
      expect(getComputedStyle(toggle).opacity).toBe("1");
      expect(getComputedStyle(artwork).opacity).toBe("0");
    });

    expect(toggle.getAttribute("data-variant")).toBe("ghost");
    await userEvent.hover(toggle);
    expect(toggle.matches(":hover")).toBe(true);

    await movePointerAway();
    await vi.waitFor(() => {
      expect(getComputedStyle(toggle).opacity).toBe("0");
      expect(getComputedStyle(artwork).opacity).toBe("1");
    });

    const leafRow = harness.button("Tickets");
    const leafIcon = leafRow.querySelector("svg");
    if (!leafIcon?.parentElement) {
      throw new Error("Missing leaf folder artwork");
    }
    await userEvent.hover(leafRow);
    expect(leafRow.closest("[data-has-children]")).toBeNull();
    expect(getComputedStyle(leafIcon.parentElement).opacity).toBe("1");
    expect(() => harness.iconButton("Collapse Tickets")).toThrow(
      "Missing icon button: Collapse Tickets",
    );
    await movePointerAway();

    await tabTo(row);
    await vi.waitFor(() => {
      expect(getComputedStyle(toggle).opacity).toBe("1");
      expect(getComputedStyle(artwork).opacity).toBe("0");
    });
    expect(document.activeElement).toBe(row);

    await act(async () => userEvent.keyboard("{ArrowDown}"));
    expect(document.activeElement).toBe(leafRow);
    await vi.waitFor(() => {
      expect(getComputedStyle(toggle).opacity).toBe("0");
      expect(getComputedStyle(artwork).opacity).toBe("1");
    });

    await act(async () => userEvent.keyboard("{ArrowUp}"));
    expect(document.activeElement).toBe(row);
    await vi.waitFor(() => {
      expect(getComputedStyle(toggle).opacity).toBe("1");
      expect(getComputedStyle(artwork).opacity).toBe("0");
    });
    row.blur();
  });

  it("hides the disclosure after a mouse toggle once the pointer leaves", async () => {
    harness.set({ folders: [folder("Travel"), folder("Tickets", "Travel")] });
    await folders.refresh();
    await harness.mount();
    clearFocus();
    await movePointerAway();
    const row = harness.button("Travel");
    const toggle = harness.iconButton("Collapse Travel");
    const icon = row.querySelector("svg");
    if (!icon?.parentElement) {
      throw new Error("Missing folder artwork");
    }
    const artwork = icon.parentElement;

    await act(async () => userEvent.click(toggle));

    expect(harness.iconButton("Expand Travel")).toBe(toggle);
    expect(document.activeElement).toBe(row);
    await movePointerAway();
    await vi.waitFor(() => {
      expect(getComputedStyle(toggle).opacity).toBe("0");
      expect(getComputedStyle(artwork).opacity).toBe("1");
    });
    row.blur();
  });

  it("swaps custom icons and cover images only on their hovered rows", async () => {
    harness.set({
      folders: [
        folder("Custom"),
        folder("Nested Custom", "Custom"),
        folder("Covered"),
        folder("Nested Covered", "Covered"),
      ],
    });
    await folders.refresh();
    await saveFolderPresentation("Custom", { icon: "camera" });
    const cover = wireSave({
      id: "cover-save",
      mediaType: "image",
      files: [
        {
          kind: "cover",
          path: "photo.png",
          mimeType: "image/png",
          sha256: "cover-sha256",
          size: 1,
        },
      ],
    });
    bridge.use({
      query: {
        "saves.get": ({ id }) => (id === "cover-save" ? cover : null),
      },
    });
    await saveFolderPresentation("Covered", { coverSaveId: "cover-save" });
    await harness.mount();
    clearFocus();
    await movePointerAway();

    const customRow = harness.button("Custom");
    const coveredRow = harness.button("Covered");
    const customIcon = customRow.querySelector("svg");
    if (!customIcon?.parentElement) {
      throw new Error("Missing custom folder artwork");
    }
    const customArtwork = customIcon.parentElement;
    await vi.waitFor(() => {
      expect(coveredRow.querySelector("img")).not.toBeNull();
    });
    const coverImage = coveredRow.querySelector("img");
    if (!coverImage?.parentElement) {
      throw new Error("Missing folder cover image");
    }
    const coverArtwork = coverImage.parentElement;
    expect(coverImage.getAttribute("src")).toContain(
      "pond://cover-save/photo.png",
    );
    const customToggle = harness.iconButton("Collapse Custom");
    const coverToggle = harness.iconButton("Collapse Covered");
    await vi.waitFor(() => {
      expect(getComputedStyle(customToggle).opacity).toBe("0");
      expect(getComputedStyle(coverToggle).opacity).toBe("0");
    });

    await userEvent.hover(customRow);
    await vi.waitFor(() => {
      expect(getComputedStyle(customToggle).opacity).toBe("1");
      expect(getComputedStyle(customArtwork).opacity).toBe("0");
    });
    expect(getComputedStyle(coverToggle).opacity).toBe("0");
    expect(getComputedStyle(coverArtwork).opacity).toBe("1");

    await movePointerAway();
    await userEvent.hover(coveredRow);
    await vi.waitFor(() => {
      expect(getComputedStyle(coverToggle).opacity).toBe("1");
      expect(getComputedStyle(coverArtwork).opacity).toBe("0");
      expect(getComputedStyle(customToggle).opacity).toBe("0");
      expect(getComputedStyle(customArtwork).opacity).toBe("1");
    });
  });

  it("expands a collapsed folder so a new subfolder can be named", async () => {
    harness.set({ folders: [folder("Travel"), folder("Tickets", "Travel")] });
    await folders.refresh();
    await harness.mount();
    await act(async () => harness.iconButton("Collapse Travel").click());
    expect(() => harness.button("Tickets")).toThrow(
      "Missing sidebar button: Tickets",
    );

    await act(async () => {
      harness.button("Travel").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    const created = folder("Untitled", "Travel");
    bridge.use({
      query: {
        "folders.create": () => {
          harness.set({ folders: [...harness.fixtures.folders, created] });
          return created;
        },
      },
    });
    await act(async () => harness.menuItem("New Subfolder").click());

    await vi.waitFor(() => {
      const input = harness.host.querySelector<HTMLInputElement>(
        'input[aria-label="Folder name"]',
      );
      expect(input).toBeInstanceOf(HTMLInputElement);
      expect(document.activeElement).toBe(input);
    });
    const input = harness.host.querySelector<HTMLInputElement>(
      'input[aria-label="Folder name"]',
    );
    if (!input) {
      throw new Error("Missing folder name input");
    }
    expect(input.value).toBe("Untitled");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("Untitled".length);
    expect(
      harness.iconButton("Collapse Travel").getAttribute("aria-expanded"),
    ).toBe("true");
    expect(harness.button("Tickets")).toBeDefined();
    expect(window.pond.query).toHaveBeenCalledWith("folders.create", {
      name: "Untitled",
      parentId: "Travel",
    });
  });

  it("opens collapsed ancestors when a nested folder is named", async () => {
    harness.set({
      folders: [
        folder("Travel"),
        folder("Europe", "Travel"),
        folder("Journal", "Europe"),
      ],
    });
    localStorage.setItem(
      libraryScopedKey("pond:collapsed-folders"),
      JSON.stringify(["Travel", "Europe"]),
    );
    await folders.refresh();
    await harness.mount();
    expect(() => harness.button("Europe")).toThrow(
      "Missing sidebar button: Europe",
    );
    expect(() => harness.button("Journal")).toThrow(
      "Missing sidebar button: Journal",
    );

    await act(async () => folders.startEditing("Journal"));

    await vi.waitFor(() => {
      const input = harness.host.querySelector<HTMLInputElement>(
        'input[aria-label="Folder name"]',
      );
      expect(input?.value).toBe("Journal");
      expect(document.activeElement).toBe(input);
    });
    expect(
      harness.iconButton("Collapse Travel").getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      harness.iconButton("Collapse Europe").getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("opens folder operations from the disclosure button", async () => {
    harness.set({ folders: [folder("Travel"), folder("Tickets", "Travel")] });
    await folders.refresh();
    await harness.mount();
    await act(async () => {
      harness.iconButton("Collapse Travel").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 24,
          clientY: 24,
        }),
      );
    });
    expect(harness.menuItem("Customize Folder")).toBeDefined();
    expect(harness.menuItem("Sort By")).toBeDefined();
  });

  it("shows positive counts only at visible folder branch boundaries", async () => {
    harness.set({
      folders: [
        folder("Jil Sander"),
        folder("Runway Year", "Jil Sander"),
        folder("Autumn Winter", "Runway Year"),
        folder("Archive", "Jil Sander"),
        folder("Empty", "Jil Sander"),
      ],
      sidebarCounts: {
        library: 6006,
        uncategorized: 0,
        untagged: 0,
        recentlyAdded: 0,
        recentlyUsed: 0,
        splitPosts: 0,
        notes: 0,
        trash: 0,
        inbox: 0,
        inboxSnoozed: 0,
        folders: {
          "Jil Sander": 6006,
          "Runway Year": 206,
          "Autumn Winter": 206,
          Archive: 5800,
          Empty: 0,
        },
        foldersDownloading: {},
      },
    });
    await folders.refresh();
    await harness.mount();

    expect(harness.button("Jil Sander").textContent).not.toContain("6,006");
    expect(harness.button("Runway Year").textContent).not.toContain("206");
    expect(harness.button("Autumn Winter").textContent).toContain("206");
    expect(harness.button("Archive").textContent).toContain("5,800");
    expect(harness.button("Empty").textContent).toBe("Empty");

    await act(async () => harness.iconButton("Collapse Runway Year").click());
    expect(harness.button("Runway Year").textContent).toContain("206");
    expect(() => harness.button("Autumn Winter")).toThrow(
      "Missing sidebar button: Autumn Winter",
    );
    expect(harness.button("Jil Sander").textContent).not.toContain("6,006");

    await act(async () => harness.iconButton("Collapse Jil Sander").click());
    expect(harness.button("Jil Sander").textContent).toContain("6,006");
    expect(() => harness.button("Runway Year")).toThrow(
      "Missing sidebar button: Runway Year",
    );
  });

  it("marks folders whose saves are still downloading", async () => {
    harness.set({
      folders: [
        folder("Pinterest"),
        folder("Kitchens", "Pinterest"),
        folder("Gardens", "Pinterest"),
      ],
      sidebarCounts: {
        library: 3,
        uncategorized: 0,
        untagged: 0,
        recentlyAdded: 0,
        recentlyUsed: 0,
        splitPosts: 0,
        notes: 0,
        trash: 0,
        inbox: 0,
        inboxSnoozed: 0,
        folders: { Pinterest: 3, Gardens: 3 },
        foldersDownloading: { Pinterest: 12, Kitchens: 12 },
      },
    });
    await folders.refresh();
    await harness.mount();
    expect(row("Kitchens")?.textContent).toBe("Kitchens12 downloading");
    expect(
      row("Kitchens")?.querySelector("[title]")?.getAttribute("title"),
    ).toBe("12 downloading");
    expect(row("Gardens")?.textContent).toBe("Gardens3");
    expect(row("Pinterest")?.textContent).toBe("Pinterest");

    await act(async () => harness.iconButton("Collapse Pinterest").click());
    expect(row("Pinterest")?.textContent).toBe("Pinterest12 downloading3");
  });
});
