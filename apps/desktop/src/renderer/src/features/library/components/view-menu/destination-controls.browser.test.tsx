import { PrefsSchema } from "@pond/schema";
import { RouterProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLibraryTestRouter } from "@/app/test/library-router";
import { libraryHeader } from "@/features/library/state/library-header";
import {
  currentSort,
  cycleSortKey,
  getViewState,
  setIncludeSubfolders,
  setSort,
  toggleSortDir,
} from "@/features/library/state/view-store";
import { bridge } from "@/shared/test/pond-bridge";
import { ViewMenu } from "./";

const POPUP = '[role="dialog"][aria-label="View Options"]';

function groups(): Array<string | null> {
  const popup = document.querySelector(POPUP);
  if (!popup) throw new Error("Missing View Options");
  return Array.from(popup.querySelectorAll("fieldset")).map((node) =>
    node.getAttribute("aria-label"),
  );
}

function sortControl(): Element | null {
  return document.querySelector(`${POPUP} [aria-label="Sort By"]`);
}

function directionControl(): Element | null {
  return document.querySelector(
    `${POPUP} [aria-label="Toggle Sort Direction"]`,
  );
}

async function sortOptions(): Promise<Array<string | null>> {
  await act(async () =>
    document.querySelector<HTMLElement>(`${POPUP} [role="combobox"]`)?.click(),
  );
  return Array.from(document.querySelectorAll('[role="option"]')).map(
    (option) => option.textContent,
  );
}

function subfoldersControl(): Element | null {
  return document.querySelector(
    `${POPUP} [aria-label="Show Subfolder Contents"]`,
  );
}

describe("view menu per destination", () => {
  let root: Root;
  let host: HTMLDivElement;

  async function openAt(path: string) {
    const router = createLibraryTestRouter(path, {
      component: () => <ViewMenu />,
    });
    await act(async () => {
      await router.load();
      root.render(<RouterProvider router={router} />);
    });
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('button[aria-label="View Options"]')
        ?.click(),
    );
    return router;
  }

  beforeEach(() => {
    bridge.use({
      query: {
        "settings.getPrefs": () => PrefsSchema.parse({}),
      },
    });
    setSort({ key: "savedAt", dir: "desc" });
    setIncludeSubfolders(true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    libraryHeader.closePopover();
    await act(async () => root.unmount());
    host.remove();
  });

  it("keeps Sort By in Notes and drops the folder switch", async () => {
    await openAt("/notes");

    expect(sortControl()).not.toBeNull();
    expect(subfoldersControl()).toBeNull();
    expect(groups()).not.toContain("Folders");
  });

  it("shows the folder switch inside a folder", async () => {
    await openAt("/folders/f1");

    expect(sortControl()).not.toBeNull();
    expect(subfoldersControl()).not.toBeNull();
  });

  it("offers Custom Order in a folder and nowhere else", async () => {
    const router = await openAt("/folders/f1");
    expect(await sortOptions()).toContain("Custom Order");
    await act(async () => router.navigate({ to: "/notes" }));
    const elsewhere = await sortOptions();
    expect(elsewhere).toContain("Date Saved");
    expect(elsewhere).not.toContain("Custom Order");
  });

  it("has no direction to toggle in Custom Order", async () => {
    await openAt("/folders/f1");
    expect(directionControl()).not.toBeNull();

    await act(async () => setSort({ key: "manual", dir: "desc" }));
    expect(directionControl()).toBeNull();

    toggleSortDir();
    expect(currentSort()).toEqual({ key: "manual", dir: "desc" });
  });

  it.each([
    "/random",
    "/recently-added",
    "/recents",
    "/split-posts/p1",
    "/trash",
  ])("hides Sort By where %s fixes the order", async (path) => {
    await openAt(path);

    expect(sortControl()).toBeNull();
    expect(subfoldersControl()).toBeNull();
    expect(groups()).toContain("Size");
  });

  it("leaves the shared sort alone when a fixed destination is asked to sort", async () => {
    await openAt("/random");

    toggleSortDir();
    cycleSortKey();
    setSort({ key: "title", dir: "asc" });

    expect(currentSort()).toEqual({ key: "savedAt", dir: "desc" });
    expect(window.localStorage.getItem("pond.sort")).not.toBe("title");
  });

  it("leaves the Library's sort alone when sorting from Trash", async () => {
    const router = await openAt("/trash");

    toggleSortDir();
    cycleSortKey();
    setSort({ key: "title", dir: "asc" });
    await act(async () => router.navigate({ to: "/" }));

    expect(currentSort()).toEqual({ key: "savedAt", dir: "desc" });
    expect(window.localStorage.getItem("pond.sort")).not.toBe("title");
  });

  it("leaves Show Subfolder Contents alone outside a folder", async () => {
    await openAt("/notes");

    setIncludeSubfolders(false);

    expect(getViewState().includeSubfolders).toBe(true);
  });

  it("carries a sort picked in Notes to the rest of the Library", async () => {
    const router = await openAt("/notes");

    setSort({ key: "editedAt", dir: "desc" });
    await act(async () => router.navigate({ to: "/" }));

    expect(currentSort()).toEqual({ key: "editedAt", dir: "desc" });
  });
});
