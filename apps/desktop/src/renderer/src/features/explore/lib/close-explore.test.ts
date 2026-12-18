import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { rememberGridLocation } from "@/features/library/view-state";
import { setAppRouter } from "@/shared/lib/app-router";
import { openExplore } from "@/shared/lib/open-explore";
import { closeExplore } from "./close-explore";

function createTestRouter(path: string) {
  return createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
}

function mount(path: string) {
  const router = createTestRouter(path);
  setAppRouter(router);
  return router.history;
}

/** Stands in for the grid page recording itself, as it does when it renders. */
function remember(href: string) {
  const router = createTestRouter(href);
  rememberGridLocation(
    router.parseLocation(router.history.location),
    router.options.stringifySearch,
    false,
  );
}

describe("closing Explore", () => {
  afterEach(() => remember("/"));

  it("returns to the empty Canvases intro it was opened from", () => {
    const history = mount("/canvases");
    openExplore();
    expect(history.location.pathname).toBe("/explore");

    closeExplore();
    expect(history.location.pathname).toBe("/canvases");
  });

  it("returns to the Folder it was opened from", () => {
    const history = mount("/folders/f1");
    openExplore("f1");

    closeExplore();
    expect(history.location.href).toBe("/folders/f1");
  });

  it("returns to the grid a Save was shown in Explore from", () => {
    const history = mount("/tags/design?sort=added");
    openExplore(undefined, { saveId: "s1" });

    closeExplore();
    expect(history.location.href).toBe("/tags/design?sort=added");
  });

  it("opens the last grid when Explore was the first page", () => {
    remember("/folders/f2?sort=name");
    const history = mount("/explore");

    closeExplore();
    expect(history.location.href).toBe("/folders/f2?sort=name");
  });
});
