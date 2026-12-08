import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useShellLayout } from "./shell-layout";

interface Frame {
  page: string;
  railOnly: boolean;
}

describe("shell layout across a navigation", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("keeps the outgoing page in its own geometry until the incoming page commits", async () => {
    const frames: Array<Frame> = [];
    const loaded = Promise.withResolvers<void>();

    function Shell() {
      const { railOnly } = useShellLayout();
      const content = useRef<HTMLDivElement>(null);
      /** Every commit is a frame the window can paint: record the geometry beside the page it frames. */
      useLayoutEffect(() => {
        frames.push({ page: content.current?.textContent ?? "", railOnly });
      });
      return (
        <div ref={content}>
          <Outlet />
        </div>
      );
    }

    const rootRoute = createRootRoute({ component: Shell });
    const sources = createRoute({
      getParentRoute: () => rootRoute,
      path: "/sources",
      component: () => "Sources",
    });
    /** Stands in for a cold, code-split Canvas route that takes a while to load. */
    const canvases = createRoute({
      getParentRoute: () => rootRoute,
      path: "/canvases",
      staticData: { sidebar: "rail" },
      loader: () => loaded.promise,
      component: () => "Canvases",
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([sources, canvases]),
      history: createMemoryHistory({ initialEntries: ["/sources"] }),
    });
    await act(async () => {
      await router.load();
      root.render(<RouterProvider router={router} />);
    });
    expect(frames.at(-1)).toEqual({ page: "Sources", railOnly: false });

    let navigation: Promise<void> = Promise.resolve();
    await act(async () => {
      navigation = router.navigate({ to: "/canvases" });
      await Promise.resolve();
    });
    expect(router.state.location.pathname).toBe("/canvases");
    expect(frames.at(-1)).toEqual({ page: "Sources", railOnly: false });

    await act(async () => {
      loaded.resolve();
      await navigation;
    });
    expect(frames.at(-1)).toEqual({ page: "Canvases", railOnly: true });
    expect(frames).not.toContainEqual({ page: "Sources", railOnly: true });
    expect(frames).not.toContainEqual({ page: "Canvases", railOnly: false });
  });
});
