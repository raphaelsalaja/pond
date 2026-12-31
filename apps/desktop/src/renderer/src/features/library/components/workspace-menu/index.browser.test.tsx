import { DEFAULT_PREFS, PrefsSchema } from "@pond/schema";
import type { QueryInput } from "@shared/query-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { libraryChrome } from "@/features/library/state/library-chrome";
import { FILE_MANAGER } from "@/shared/lib/platform";
import { savePrefsSection } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { WorkspaceMenu } from ".";

const SHOW_IN_FILE_MANAGER = `Show in ${FILE_MANAGER}`;

async function openRowActions(name: string): Promise<Array<string>> {
  const trigger = document.querySelector<HTMLElement>(
    `[aria-label="${name} Actions"]`,
  );
  if (!trigger) {
    throw new Error(`Missing actions for ${name}`);
  }
  await act(async () => trigger.click());
  return vi.waitFor(() => {
    const menus = document.querySelectorAll('[role="menu"]');
    expect(menus).toHaveLength(2);
    return [...(menus[1]?.querySelectorAll('[role="menuitem"]') ?? [])].map(
      (item) => item.textContent?.trim() ?? "",
    );
  });
}

function menuItem(label: string): HTMLElement {
  const item = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((entry) => entry.textContent?.includes(label));
  if (!item) {
    throw new Error(`Missing ${label}`);
  }
  return item;
}

describe("workspace menu", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    bridge.use({
      query: {
        "settings.getPrefs": () => DEFAULT_PREFS,
        "settings.setPrefs": (patch) => ({
          ok: true,
          prefs: PrefsSchema.parse({
            ...DEFAULT_PREFS,
            window: { ...DEFAULT_PREFS.window, ...patch?.window },
          }),
        }),
        "library.info": () => ({
          path: "/Users/rafa/Memes.pond",
          name: "Memes",
          icon: null,
          mark: null,
          accent: null,
        }),
        "library.recent": () => [
          {
            path: "/Users/rafa/Memes.pond",
            name: "Memes",
            available: true,
            active: true,
            lastOpened: 2,
            icon: null,
            accent: null,
          },
          {
            path: "/Users/rafa/Work.pond",
            name: "Work",
            available: true,
            active: false,
            lastOpened: 1,
            icon: null,
            accent: null,
          },
          {
            path: "/Volumes/Archive/Old.pond",
            name: "Old",
            available: false,
            active: false,
            lastOpened: 0,
            icon: null,
            accent: null,
          },
        ],
        "library.pickFolder": () => ({
          ok: true,
          path: "/Users/rafa/Libraries",
        }),
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(() => savePrefsSection("window", { interfaceZoom: 100 }));
    await act(async () => root.unmount());
    host.remove();
  });

  async function openMenu() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <WorkspaceMenu />
        </QueryClientProvider>,
      );
    });
    const trigger = host.querySelector("button");
    if (!trigger) {
      throw new Error("Missing workspace menu trigger");
    }
    await vi.waitFor(() =>
      expect(trigger.getAttribute("aria-label")).toBe("Memes"),
    );
    await act(async () => trigger.click());
  }

  async function openLibraryMenu() {
    await openMenu();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Library Settings"),
    );
  }

  it("shows a compact library menu", async () => {
    await openLibraryMenu();
    const text = document.body.textContent ?? "";
    expect(host.querySelector("button img")).toBeTruthy();
    expect(
      document
        .querySelector<HTMLElement>('[role="menu"]')
        ?.style.getPropertyValue("--menu-width"),
    ).toBe(`${libraryChrome.getState().sidebarWidth - 30}px`);
    expect(text).toContain("Memes");
    expect(text).toContain("Work");
    expect(text).toContain("Create Library");
    expect(text).toContain("Open Library");
    expect(text).toContain("Merge Library");
    expect(text).toContain("Library Settings");
    expect(text).not.toContain("Switch Library");
    expect(text).not.toContain("Check for Updates");
    for (const label of ["Create Library", "Open Library", "Merge Library"]) {
      expect(menuItem(label).querySelector("svg")).not.toBeNull();
    }
  });

  it("matches the sidebar on screen when the interface is zoomed out", async () => {
    await savePrefsSection("window", { interfaceZoom: 50 });
    await openLibraryMenu();
    const { sidebarWidth } = libraryChrome.getState();
    await vi.waitFor(() =>
      expect(
        document
          .querySelector<HTMLElement>('[role="menu"]')
          ?.style.getPropertyValue("--menu-width"),
      ).toBe(`${sidebarWidth * 2 - 30}px`),
    );
  });

  it("switches to a recent library", async () => {
    const switched = Promise.withResolvers<QueryInput<"library.switchTo">>();
    bridge.use({
      query: {
        "library.switchTo": (input) => {
          switched.resolve(input);
          return { ok: true, path: input.path };
        },
      },
    });
    await openLibraryMenu();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Work"));
    const work = menuItem("Work");
    await act(async () => work.click());
    await expect(switched.promise).resolves.toEqual({
      path: "/Users/rafa/Work.pond",
    });
  });

  it("creates a new library", async () => {
    const created = Promise.withResolvers<QueryInput<"library.createAt">>();
    bridge.use({
      query: {
        "library.createAt": (input) => {
          created.resolve(input);
          return { ok: true, path: `${input.path}/${input.name}.pond` };
        },
      },
    });
    await openLibraryMenu();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Create Library"),
    );
    const item = menuItem("Create Library");
    await act(async () => item.click());
    await expect(created.promise).resolves.toEqual({
      path: "/Users/rafa/Libraries",
      name: "My Pond",
    });
  });

  it("merges another library", async () => {
    const merged = Promise.withResolvers<
      QueryInput<"library.mergeFrom"> | undefined
    >();
    bridge.use({
      query: {
        "library.mergeFrom": (input) => {
          merged.resolve(input);
          return { ok: true };
        },
      },
    });
    await openLibraryMenu();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Merge Library"),
    );
    const item = menuItem("Merge Library");
    await act(async () => item.click());
    await expect(merged.promise).resolves.toEqual({});
  });

  it("reveals a recent library from its row actions", async () => {
    const revealed =
      Promise.withResolvers<QueryInput<"library.recent.reveal">>();
    bridge.use({
      query: {
        "library.recent.reveal": (input) => {
          revealed.resolve(input);
          return { ok: true };
        },
      },
    });
    await openLibraryMenu();
    await expect(openRowActions("Work")).resolves.toEqual([
      "Open in New Window",
      SHOW_IN_FILE_MANAGER,
      "Remove from List",
    ]);
    const reveal = menuItem(SHOW_IN_FILE_MANAGER);
    await act(async () => reveal.click());
    await expect(revealed.promise).resolves.toEqual({
      path: "/Users/rafa/Work.pond",
    });
  });

  it("opens another library in a window of its own and keeps this one", async () => {
    const opened =
      Promise.withResolvers<QueryInput<"library.openInNewWindow">>();
    const switched: Array<string> = [];
    bridge.use({
      query: {
        "library.openInNewWindow": (input) => {
          opened.resolve(input);
          return { ok: true, path: input?.path ?? "" };
        },
        "library.switchTo": (input) => {
          switched.push(input?.path ?? "");
          return { ok: true, path: input?.path ?? "" };
        },
      },
    });
    await openLibraryMenu();
    await openRowActions("Work");
    const open = menuItem("Open in New Window");
    await act(async () => open.click());
    await expect(opened.promise).resolves.toEqual({
      path: "/Users/rafa/Work.pond",
    });
    expect(switched).toEqual([]);
  });

  it("removes a library whose folder is missing", async () => {
    const removed =
      Promise.withResolvers<QueryInput<"library.recent.remove">>();
    bridge.use({
      query: {
        "library.recent.remove": (input) => {
          removed.resolve(input);
          return { ok: true };
        },
      },
    });
    await openLibraryMenu();
    await expect(openRowActions("Old")).resolves.toEqual(["Remove from List"]);
    const remove = menuItem("Remove from List");
    await act(async () => remove.click());
    await expect(removed.promise).resolves.toEqual({
      path: "/Volumes/Archive/Old.pond",
    });
  });

  it("keeps the open library on the list", async () => {
    await openLibraryMenu();
    await expect(openRowActions("Memes")).resolves.toEqual([
      SHOW_IN_FILE_MANAGER,
    ]);
  });
});
