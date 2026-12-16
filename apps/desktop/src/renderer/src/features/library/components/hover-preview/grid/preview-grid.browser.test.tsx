import { PrefsSchema } from "@pond/schema";
import { isElement } from "@pond/ui/dom";
import type { WireSave } from "@shared/wire";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { normalise } from "@/features/saves";
import { resultNavigation, selection } from "@/features/saves/navigation";
import { pool } from "@/features/saves/pool";
import { loadPrefs } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { HoverPreview } from "../";

const NOTE_PAGE = 1 / Math.SQRT2;

let root: Root | null = null;

function mediaFixture(
  id: string,
  kind: "image" | "video",
  width: number,
  height: number,
): WireSave {
  return wireSave({
    id,
    source: "web",
    sourceId: id,
    url: `https://fixture.test/${id}`,
    title: id,
    mediaType: kind,
    width,
    height,
    files: [
      {
        path: kind === "image" ? `${id}.png` : `${id}.mp4`,
        kind,
        mimeType: kind === "image" ? "image/png" : "video/mp4",
        sha256: id,
        size: 1,
        width,
        height,
      },
      ...(kind === "video"
        ? [
            {
              path: `${id}-poster.jpg`,
              kind: "poster",
              mimeType: "image/jpeg",
              sha256: `${id}-poster`,
              size: 1,
              width,
              height,
            },
          ]
        : []),
    ],
  });
}

const NOTE = wireSave({
  id: "note",
  title: "note",
  notes: "# Title\n\nBody",
  mediaType: "text",
  files: [],
});

async function open(
  fixtures: ReadonlyArray<WireSave>,
  ids = fixtures.map((fixture) => fixture.id),
) {
  for (const fixture of fixtures) {
    const save = normalise(fixture);
    if (!save) throw new Error("Invalid fixture");
    pool.upsert(save);
  }
  const prefs = PrefsSchema.parse({
    viewer: { spaceAction: "preview", galleryFit: "fill" },
  });
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    query: {
      "settings.getPrefs": () => prefs,
      "saves.getMany": (params: { ids: Array<string> }) =>
        params.ids.map((id) => mediaFixture(id, "image", 300, 200)),
    },
  });
  await loadPrefs();
  resultNavigation.setSource({
    ids: ids.slice(0, 50),
    allIds: async () => ids,
  });
  selection.set(ids);
  selection.setCursor(ids[0] ?? null);
  const host = document.createElement("div");
  host.setAttribute("data-save-collection", "");
  host.tabIndex = 0;
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<HoverPreview />));
  host.focus();
  await press(" ", "Space");
}

async function press(key: string, code = key) {
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

/** Reads each picture as it mounts: `pond://` only resolves inside the app, and a card drops media that fails to load. */
function watchObjectFit() {
  const fits: Array<string> = [];
  const observer = new MutationObserver((records) => {
    for (const node of records.flatMap((record) => [...record.addedNodes])) {
      if (!isElement(node)) continue;
      for (const media of node.querySelectorAll(
        "[role='option'] :is(img, video)",
      )) {
        fits.push(getComputedStyle(media).objectFit);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return { fits, stop: () => observer.disconnect() };
}

const tiles = () => [
  ...document.querySelectorAll<HTMLElement>(
    "[data-quick-preview] [role='option']",
  ),
];

function ratio(id: string): number {
  const tile = tiles().find((node) => node.ariaLabel === id);
  return tile ? tile.offsetWidth / tile.offsetHeight : 0;
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  resultNavigation.setSource({ ids: [] });
  selection.clear();
  pool.clear();
  document.body.replaceChildren();
});

it("shows images, video and Notes whole at their own shapes, even with the Library set to Fill", async () => {
  const { fits, stop } = watchObjectFit();
  await open([
    mediaFixture("landscape", "image", 1600, 900),
    mediaFixture("portrait", "image", 600, 900),
    mediaFixture("strip", "image", 6000, 400),
    mediaFixture("clip", "video", 1080, 1920),
    NOTE,
  ]);
  stop();
  expect(ratio("landscape")).toBeCloseTo(16 / 9, 1);
  expect(ratio("portrait")).toBeCloseTo(2 / 3, 1);
  expect(ratio("clip")).toBeCloseTo(9 / 16, 1);
  expect(ratio("note")).toBeCloseTo(NOTE_PAGE, 1);
  expect(fits.length).toBeGreaterThanOrEqual(4);
  expect(new Set(fits)).toEqual(new Set(["contain"]));
  const popup = document.querySelector("[data-quick-preview]");
  const scroller = popup?.querySelector("[role='listbox']")?.parentElement;
  expect(scroller?.scrollHeight).toBe(scroller?.clientHeight);
});

it("loads a huge selection as it scrolls and draws only the rows near view", async () => {
  const ids = Array.from({ length: 5000 }, (_, index) => `save-${index}`);
  await open(
    ids.slice(0, 50).map((id) => mediaFixture(id, "image", 300, 200)),
    ids,
  );
  await expect.poll(() => pool.get("save-199")?.id).toBe("save-199");
  expect(pool.get("save-1000")).toBeUndefined();
  expect(tiles().length).toBeGreaterThan(5);
  expect(tiles().length).toBeLessThan(60);

  await press("End");
  await expect.poll(() => pool.get("save-399")?.id).toBe("save-399");
  expect(pool.get("save-1000")).toBeUndefined();
  expect(tiles().length).toBeLessThan(80);
  const active = document.querySelector<HTMLElement>(
    "[data-quick-preview] [aria-selected='true']",
  );
  const popup = document.querySelector("[data-quick-preview]");
  expect(active?.ariaLabel).toBe("save-199");
  expect(active?.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    popup?.getBoundingClientRect().bottom ?? 0,
  );
});
