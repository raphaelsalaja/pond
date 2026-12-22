import { createRoute } from "@tanstack/react-router";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentLocation } from "@/app/test/library-router";
import { folders } from "@/features/library/state/folders";
import { getLibraryNav } from "@/features/library/state/library-chrome";
import {
  currentSort,
  getViewState,
  setSort,
} from "@/features/library/state/view-store";
import { Route as CanvasesRoute } from "@/routes/_library/canvases";
import { createFolderSidebarHarness, folder } from "./test-harness";

describe("folder sidebar navigation", () => {
  const harness = createFolderSidebarHarness();

  beforeEach(() => harness.setup());
  afterEach(() => harness.cleanup());

  function current(): Array<Element> {
    return [...harness.host.querySelectorAll('[aria-current="page"]')];
  }

  it("separates the library switcher from rail navigation with a divider", async () => {
    await harness.mount();
    const switcher = await vi.waitFor(() => harness.iconButton("My Pond"));
    const divider = harness.host.querySelector("nav hr");
    const library = harness.button("Library");
    if (!divider) throw new Error("Expected rail divider");
    expect(
      switcher.compareDocumentPosition(divider) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      divider.compareDocumentPosition(library) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await act(async () => switcher.click());
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain("Library Settings");
    });
  });

  it("shuffles Random without rewriting the sort other destinations share", async () => {
    setSort({ key: "editedAt", dir: "desc" });
    const router = await harness.mount();
    const seed = getViewState().randomSeed;

    await act(async () => harness.button("Random").click());

    expect(router.state.location.pathname).toBe("/random");
    expect(getViewState().randomSeed).not.toBe(seed);
    expect(currentSort()).toEqual({ key: "editedAt", dir: "desc" });

    await act(async () => harness.button("Notes").click());

    expect(currentSort()).toEqual({ key: "editedAt", dir: "desc" });
  });

  it("renders the Fish rail icon monochrome until Fish is active", async () => {
    await harness.mount();
    const fishButton = harness.button("Fish");
    const mark = fishButton.querySelector("span > span");
    if (!mark) throw new Error("Expected Fish mark element");
    expect(
      getComputedStyle(mark).getPropertyValue("--avatar-body").trim(),
    ).toBe("currentColor");

    await act(async () => fishButton.click());
    await vi.waitFor(() => {
      expect(
        getComputedStyle(mark).getPropertyValue("--avatar-body").trim(),
      ).not.toBe("currentColor");
    });
  });

  it("opens a fish from the Fish group", async () => {
    harness.set({
      fish: [
        {
          id: "default",
          name: "Koi",
          color: "orange",
          species: "koi",
          instructions: "",
          scope: { folderIds: [], tags: [] },
          model: null,
          routines: [],
          lastRun: null,
          createdAt: 0,
          updatedAt: 0,
          activity: null,
          latest: null,
        },
      ],
    });
    const router = await harness.mount();
    await act(async () => {});
    await act(async () => harness.button("Fish").click());
    expect(router.state.location.pathname).toBe("/fish/default");
    expect(current()).toEqual([harness.button("Koi")]);

    await act(async () => router.history.push("/"));
    expect(harness.button("Koi").getAttribute("aria-current")).toBeNull();
    await act(async () => harness.button("Koi").click());
    expect(router.state.location.pathname).toBe("/fish/default");
    expect(current()).toEqual([harness.button("Koi")]);
  });

  it("leaves the Library panel beside the grid after the empty Canvases intro", async () => {
    const router = await harness.mount("/", {
      routes: (library) => [
        createRoute({
          getParentRoute: () => library,
          path: "canvases",
          staticData: CanvasesRoute.options.staticData,
        }),
      ],
    });
    await act(async () => {});
    const text = () => harness.host.textContent ?? "";

    await act(async () => harness.button("Canvases").click());
    await vi.waitFor(() =>
      expect(router.state.resolvedLocation?.pathname).toBe("/canvases"),
    );
    expect(harness.button("Canvases").getAttribute("aria-pressed")).toBe(
      "true",
    );
    await act(async () => harness.button("Canvases").click());
    expect(router.state.location.pathname).toBe("/canvases");

    await act(async () => router.history.push("/"));
    await vi.waitFor(() =>
      expect(router.state.resolvedLocation?.pathname).toBe("/"),
    );
    expect(text()).not.toContain("No canvases yet");
    expect(harness.button("Canvases").getAttribute("aria-pressed")).not.toBe(
      "true",
    );
  });

  it("names the Downloads count on its rail button", async () => {
    harness.set({ queueSummary: { actionable: 3 } });
    const router = await harness.mount();
    const button = await vi.waitFor(() => harness.button("Downloads, 3"));
    await act(async () => button.click());
    expect(router.state.location.pathname).toBe("/downloads");
  });

  it.each([
    ["accent", "saves are moving", { progressing: 2, stuck: 1 }],
    ["accent", "you paused the queue", { progressing: 0, stuck: 0 }],
    ["negative", "only stuck saves are left", { progressing: 0, stuck: 1 }],
  ])("gives Downloads the %s dot when %s", async (tone, _when, queue) => {
    harness.set({ queueSummary: { actionable: 3, ...queue } });
    await harness.mount();
    const button = await vi.waitFor(() => harness.button("Downloads, 3"));
    expect(button.querySelector(`[data-tone="${tone}"]`)).not.toBeNull();
  });

  it("puts Sources before Downloads in the rail", async () => {
    await harness.mount();
    const sources = harness.button("Sources");
    const downloads = harness.button("Downloads");
    expect(
      sources.compareDocumentPosition(downloads) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("opens Sources and Downloads in the main window", async () => {
    const router = await harness.mount();
    await act(async () => harness.button("Sources").click());
    expect(router.state.location.pathname).toBe("/sources");
    expect(current()).toEqual([harness.button("Sources")]);

    await act(async () => harness.button("Downloads").click());
    expect(router.state.location.pathname).toBe("/downloads");
    expect(current()).toEqual([harness.button("Downloads")]);
  });

  it("opens Uncategorized from the sidebar", async () => {
    const router = await harness.mount();
    await act(async () => harness.button("Uncategorized").click());
    expect(router.state.location.pathname).toBe("/uncategorized");
    expect(getLibraryNav()).toEqual({ kind: "uncategorized" });
    expect(harness.button("Uncategorized").getAttribute("aria-current")).toBe(
      "page",
    );
    expect(harness.button("All").getAttribute("aria-current")).toBeNull();
  });

  it("opens Untagged from the sidebar", async () => {
    const router = await harness.mount();
    await act(async () => harness.button("Untagged").click());
    expect(router.state.location.pathname).toBe("/untagged");
    expect(harness.button("Untagged").getAttribute("aria-current")).toBe(
      "page",
    );
    expect(harness.button("All").getAttribute("aria-current")).toBeNull();
  });

  it("shows counts on library destinations", async () => {
    harness.set({ sidebarCounts: { recentlyUsed: 4 } });
    await harness.mount();
    expect(harness.button("Recently Used").textContent).toContain("4");
    for (const label of ["All", "Uncategorized", "Untagged"]) {
      expect(harness.button(label).textContent).toContain("0");
    }
  });

  it("opens the Inbox from the rail button named with its count", async () => {
    harness.set({ sidebarCounts: { inbox: 13 } });
    const router = await harness.mount();
    const inbox = await vi.waitFor(() => harness.button("Inbox, 13"));
    await act(async () => inbox.click());
    expect(currentLocation(router).pathname).toBe("/inbox");
    expect(getLibraryNav()).toEqual({ kind: "inbox" });
    expect(inbox.getAttribute("aria-current")).toBe("page");
  });

  it("opens Tags from the rail with an outline icon", async () => {
    const router = await harness.mount();
    const tags = harness.button("Tags");
    expect(tags.querySelector('[stroke="currentColor"]')).not.toBeNull();
    await act(async () => tags.click());
    expect(router.state.location.pathname).toBe("/tags");
    expect(tags.getAttribute("aria-current")).toBe("page");
  });

  it.each([
    ["/tags", "Tags"],
    ["/untagged", "Untagged"],
  ])("highlights only %s when opened directly", async (path, label) => {
    await harness.mount(path);
    expect(harness.host.querySelectorAll('[aria-current="page"]')).toHaveLength(
      1,
    );
    const current =
      harness.host.querySelector('[aria-current="page"]') ?? harness.host;
    expect(
      current.getAttribute("aria-label") ?? harness.rowLabel(current),
    ).toBe(label);
  });

  it.each([["/untagged", "Untagged"]])(
    "updates the %s highlight across route history",
    async (path, label) => {
      const router = await harness.mount(path);
      await act(async () => harness.button("All").click());
      expect(router.state.location.pathname).toBe("/");
      expect(harness.button("All").getAttribute("aria-current")).toBe("page");
      await act(async () => router.history.back());
      expect(router.state.location.pathname).toBe(path);
      expect(harness.button(label).getAttribute("aria-current")).toBe("page");
      expect(harness.button("All").getAttribute("aria-current")).toBeNull();
      await act(async () => harness.button("Uncategorized").click());
      expect(harness.button(label).getAttribute("aria-current")).toBeNull();
      expect(harness.button("Uncategorized").getAttribute("aria-current")).toBe(
        "page",
      );
    },
  );

  /** Rail pages swap the sidebar to their own filter list, whose rows mark the open filter with `aria-current="true"`. */
  function highlighted(): Array<string> {
    const labels = [
      ...harness.host.querySelectorAll(
        'button[aria-current="page"], button[aria-selected="true"]',
      ),
    ].map((node) => node.getAttribute("aria-label") ?? harness.rowLabel(node));
    return [...new Set(labels.filter((label) => label.length > 0))];
  }

  it("follows the open destination across folders and built-in collections", async () => {
    harness.set({ folders: [folder("Repos"), folder("Design")] });
    await folders.refresh();
    const router = await harness.mount();

    expect(highlighted()).toEqual(["All"]);

    await act(async () => harness.button("Repos").click());
    expect(router.state.location.pathname).toBe("/folders/Repos");
    expect(highlighted()).toEqual(["Repos"]);

    await act(async () => harness.button("Design").click());
    expect(router.state.location.pathname).toBe("/folders/Design");
    expect(highlighted()).toEqual(["Design"]);

    await act(async () => harness.button("Downloads").click());
    expect(router.state.location.pathname).toBe("/downloads");
    expect(highlighted()).toEqual(["Downloads"]);

    await act(async () => router.history.back());
    expect(router.state.location.pathname).toBe("/folders/Design");
    expect(highlighted()).toEqual(["Design"]);

    await act(async () => harness.button("Repos").click());
    expect(router.state.location.pathname).toBe("/folders/Repos");
    expect(highlighted()).toEqual(["Repos"]);

    await act(async () => harness.button("Sources").click());
    expect(router.state.location.pathname).toBe("/sources");
    expect(highlighted()).toEqual(["Sources"]);

    await act(async () => router.history.back());
    expect(router.state.location.pathname).toBe("/folders/Repos");
    await act(async () => harness.button("Design").click());
    expect(highlighted()).toEqual(["Design"]);

    await act(async () => harness.button("Recently Added").click());
    expect(router.state.location.pathname).toBe("/recently-added");
    expect(highlighted()).toEqual(["Recently Added"]);

    await act(async () => harness.button("Trash").click());
    expect(router.state.location.pathname).toBe("/trash");
    expect(highlighted()).toEqual(["Trash"]);

    await act(async () => harness.button("Uncategorized").click());
    expect(router.state.location.pathname).toBe("/uncategorized");
    expect(highlighted()).toEqual(["Uncategorized"]);

    await act(async () => harness.button("Tags").click());
    expect(router.state.location.pathname).toBe("/tags");
    expect(highlighted()).toEqual(["Tags"]);

    await act(async () => router.history.back());
    expect(router.state.location.pathname).toBe("/uncategorized");
    await act(async () => harness.button("Untagged").click());
    expect(router.state.location.pathname).toBe("/untagged");
    expect(highlighted()).toEqual(["Untagged"]);

    await act(async () => harness.button("All").click());
    expect(router.state.location.pathname).toBe("/");
    expect(highlighted()).toEqual(["All"]);

    await act(async () => harness.button("Repos").click());
    await act(async () => harness.button("Downloads").click());
    expect(highlighted()).toEqual(["Downloads"]);
    await act(async () => router.history.back());
    expect(router.state.location.pathname).toBe("/folders/Repos");
    expect(getLibraryNav()).toEqual({ kind: "folder", id: "Repos" });
    expect(highlighted()).toEqual(["Repos"]);
  });

  it("groups library destinations", async () => {
    await harness.mount();
    const labels = [...harness.host.querySelectorAll("button")].map(
      harness.rowLabel,
    );
    const library = labels.indexOf("All");
    const uncategorized = labels.indexOf("Uncategorized");
    const untagged = labels.indexOf("Untagged");
    expect(library).toBeLessThan(uncategorized);
    expect(uncategorized).toBeLessThan(untagged);
  });

  it("does not collapse library and downloads groups", async () => {
    await harness.mount();
    const toggles = [
      ...harness.host.querySelectorAll("button[aria-expanded]"),
    ].map((node) => node.textContent?.trim());
    expect(toggles).toContain("Smart Folders");
    expect(toggles).toContain("Folders");
    expect(toggles).not.toContain("Library");
    expect(toggles).not.toContain("Downloads");
  });
});
