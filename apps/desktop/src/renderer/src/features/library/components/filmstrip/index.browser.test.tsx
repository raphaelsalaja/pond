import { PrefsSchema } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentLocation, openLibraryAt } from "@/app/test/library-router";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { resultNavigation, selection } from "@/features/saves/navigation";
import { pool } from "@/features/saves/state/pool";
import { bridge } from "@/shared/test/pond-bridge";
import { Filmstrip, FILMSTRIP_THUMB_HEIGHT, thumbWidth } from "./index";

const ALL = Array.from({ length: 60 }, (_, index) => `s${index}`);
const FIRST_PAGE = ALL.slice(0, 40);

function upsert(id: string, width = 400, height = 300): void {
  const save = normalise(
    SavePatchSchema.parse({
      id,
      url: `https://example.com/${id}`,
      title: `Save ${id}`,
      width,
      height,
    }),
  );
  if (!save) throw new Error("Invalid Save fixture");
  pool.upsert(save);
}

function thumbs(): Array<HTMLButtonElement> {
  return [
    ...document.querySelectorAll<HTMLButtonElement>("[data-filmstrip-id]"),
  ];
}

function strip(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-filmstrip]");
  if (!element) throw new Error("Missing Filmstrip");
  return element;
}

describe("filmstrip", () => {
  let host: HTMLDivElement;
  let root: Root;
  let loads: number;

  function publish(ids: ReadonlyArray<string>): void {
    resultNavigation.setSource({
      key: "film",
      ids,
      total: ALL.length,
      loadedIds: () => ids,
      allIds: async () => ALL,
      loadMore: async () => {
        loads += 1;
        publish(ALL.slice(0, ids.length + 20));
      },
    });
  }

  async function mount(saveId: string): Promise<void> {
    await act(async () =>
      root.render(
        <div style={{ width: 600 }}>
          <Filmstrip saveId={saveId} />
        </div>,
      ),
    );
  }

  beforeEach(() => {
    bridge.use({
      machinePace: async () => ({ thermal: "nominal", onBattery: false }),
      query: {
        "settings.getPrefs": () => PrefsSchema.parse({}),
      },
    });
    for (const id of ALL) upsert(id);
    upsert("s1", 1200, 300);
    upsert("s2", 300, 1200);
    loads = 0;
    publish(FIRST_PAGE);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    resultNavigation.setSource({ key: "empty", ids: [] });
    selection.clear();
    pool.clear();
  });

  it("keeps each Save's shape within a thumbnail's bounds", () => {
    expect(thumbWidth("s0")).toBe(Math.round(FILMSTRIP_THUMB_HEIGHT * (4 / 3)));
    expect(thumbWidth("s1")).toBe(FILMSTRIP_THUMB_HEIGHT * 2);
    expect(thumbWidth("s2")).toBe(FILMSTRIP_THUMB_HEIGHT / 2);
    expect(thumbWidth("missing")).toBe(FILMSTRIP_THUMB_HEIGHT);
  });

  it("marks the Save the viewer shows and opens another when chosen", async () => {
    const router = await openLibraryAt("/?save=s0");
    await mount("s0");
    const [first, second] = thumbs();
    expect(first?.getAttribute("aria-current")).toBe("true");
    expect(first?.tabIndex).toBe(0);
    expect(second?.hasAttribute("aria-current")).toBe(false);
    expect(second?.tabIndex).toBe(-1);

    await act(async () => second?.click());
    await vi.waitFor(() =>
      expect(currentLocation(router).search.save).toBe("s1"),
    );
    expect(selection.getCursor()).toBe("s1");
  });

  it("scrolls to the Save the viewer steps to and loads the next page near the end", async () => {
    await openLibraryAt("/?save=s0");
    await mount("s0");
    expect(strip().scrollLeft).toBe(0);
    expect(loads).toBe(0);

    await mount("s39");
    await vi.waitFor(() => expect(strip().scrollLeft).toBeGreaterThan(0));
    await vi.waitFor(() => expect(loads).toBeGreaterThan(0));
    await vi.waitFor(() =>
      expect(
        thumbs().some((thumb) => thumb.dataset.filmstripId === "s45"),
      ).toBe(true),
    );
    const current = thumbs().find(
      (thumb) => thumb.dataset.filmstripId === "s39",
    );
    const box = current?.getBoundingClientRect();
    const view = strip().getBoundingClientRect();
    expect(box && box.left >= view.left && box.right <= view.right).toBe(true);
  });
});
