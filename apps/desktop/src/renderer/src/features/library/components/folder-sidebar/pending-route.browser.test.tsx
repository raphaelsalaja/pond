import { createRoute } from "@tanstack/react-router";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route as CanvasesRoute } from "@/routes/_library/canvases";
import { createFolderSidebarHarness } from "./test-harness";

describe("folder sidebar while a route loads", () => {
  const harness = createFolderSidebarHarness();

  beforeEach(() => harness.setup());
  afterEach(() => harness.cleanup());

  it("lights Canvases in the rail only once the intro route commits", async () => {
    const loaded = Promise.withResolvers<void>();
    const router = await harness.mount("/sources", {
      routes: (library) => [
        /** Stands in for a cold, code-split Canvas route that takes a while to load. */
        createRoute({
          getParentRoute: () => library,
          path: "canvases",
          staticData: CanvasesRoute.options.staticData,
          loader: () => loaded.promise,
        }),
      ],
    });
    await act(async () => {});
    const text = () => harness.host.textContent ?? "";
    const pressed = () =>
      harness.button("Canvases").getAttribute("aria-pressed") === "true";
    expect(text()).not.toContain("No canvases yet");

    await act(async () => harness.button("Canvases").click());
    expect(router.state.location.pathname).toBe("/canvases");
    expect(router.state.resolvedLocation?.pathname).toBe("/sources");
    expect(text()).not.toContain("No canvases yet");
    expect(pressed()).toBe(false);

    await act(async () => {
      loaded.resolve();
      await vi.waitFor(() =>
        expect(router.state.resolvedLocation?.pathname).toBe("/canvases"),
      );
    });
    expect(pressed()).toBe(true);
    /** The intro is rail-only, so the Sidebar keeps the panel the grid will show again. */
    expect(text()).not.toContain("No canvases yet");
  });
});
