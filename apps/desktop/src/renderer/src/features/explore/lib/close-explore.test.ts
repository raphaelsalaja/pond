import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rememberGridLocation } from "@/features/library/view-state";
import { setAppRouter } from "@/shared/lib/app-router";
import { openExplore } from "@/shared/lib/open-explore";
import { closeExplore, closeExploreOnEscape } from "./close-explore";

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

function pressEscape(
  target: EventTarget,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

describe("closing Explore", () => {
  beforeEach(() => {
    window.addEventListener("keydown", closeExploreOnEscape);
  });

  afterEach(() => {
    window.removeEventListener("keydown", closeExploreOnEscape);
    remember("/");
  });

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

  it("closes on a plain Escape that reaches the page", () => {
    const history = mount("/folders/f1");
    openExplore("f1");

    const event = pressEscape(document.body);
    expect(history.location.href).toBe("/folders/f1");
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves Explore open when Escape was already handled", () => {
    const history = mount("/folders/f1");
    openExplore("f1");
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    event.preventDefault();

    window.dispatchEvent(event);
    expect(history.location.pathname).toBe("/explore");
  });

  it("leaves Explore open for Escape in an editable field", () => {
    const history = mount("/folders/f1");
    openExplore("f1");
    const input = document.createElement("input");
    document.body.append(input);

    pressEscape(input);
    expect(history.location.pathname).toBe("/explore");
    input.remove();
  });

  it("leaves Explore open for a modified Escape", () => {
    const history = mount("/folders/f1");
    openExplore("f1");

    pressEscape(window, { metaKey: true });
    expect(history.location.pathname).toBe("/explore");
  });
});
