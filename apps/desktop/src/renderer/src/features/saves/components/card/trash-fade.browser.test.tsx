import "@pond/theme/motion.css";
import { Tooltip } from "@pond/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LibraryGridProvider } from "@/features/saves/components/card/context";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import { wireSave } from "@/shared/test/wire-save";
import { SaveCard } from "./";

const SLOT = {
  width: 200,
  height: 240,
  previewHeight: 180,
  top: 300,
  left: 400,
};

const CALLBACKS = {
  onClick: () => {},
  onAuxClick: () => {},
  onDoubleClick: () => {},
};

let host: HTMLDivElement;
let root: Root;

function put(deletedAt: number | null) {
  const save = normalise(
    SavePatchSchema.parse(wireSave({ id: "a", title: "a" })),
  );
  if (!save) throw new Error("Invalid fixture");
  pool.upsert({ ...save, deletedAt });
}

async function mount(fadeTrashed: boolean) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <Tooltip.Provider>
          <LibraryGridProvider
            callbacks={CALLBACKS}
            multiSelectActive={false}
            fadeTrashed={fadeTrashed}
          >
            <SaveCard id="a" view="grid" slot={SLOT} />
          </LibraryGridProvider>
        </Tooltip.Provider>
      </QueryClientProvider>,
    ),
  );
}

function card(): HTMLElement {
  const element = host.querySelector<HTMLElement>("[data-library-card]");
  if (!element) throw new Error("Missing card");
  return element;
}

function opacity(): number {
  return Number(getComputedStyle(card()).opacity);
}

/** Holds each fade until the test ends it, so a slow machine can't finish one first. Reading the opacity gives the fade a style to start from. */
function holdFades() {
  host.style.setProperty("--ds-duration-snap", "60s");
  expect(opacity()).toBe(1);
}

function fade(): Animation {
  const found = card()
    .getAnimations()
    .find(
      (animation) =>
        "transitionProperty" in animation &&
        animation.transitionProperty === "opacity",
    );
  if (!found) throw new Error("The card isn't fading");
  return found;
}

beforeEach(() => {
  put(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.removeAttribute("data-reduce-motion");
  pool.clear();
});

it("fades a trashed card from fully visible, in place, within 150 ms", async () => {
  await mount(true);
  const before = card();
  const { left, top } = before.getBoundingClientRect();
  expect(getComputedStyle(before).transitionDuration).toBe("0.15s");
  holdFades();
  await act(async () => put(5));

  const animation = fade();
  animation.pause();
  animation.currentTime = 0;
  expect(opacity()).toBe(1);

  animation.finish();
  expect(opacity()).toBe(0);
  expect(card()).toBe(before);
  expect(card().getBoundingClientRect()).toMatchObject({ left, top });
});

it("fades back in when the move to Trash is undone or fails", async () => {
  await mount(true);
  holdFades();
  await act(async () => put(5));
  fade().finish();
  expect(opacity()).toBe(0);
  await act(async () => put(null));
  fade().finish();
  expect(opacity()).toBe(1);
});

it("leaves the card in place with reduced motion", async () => {
  document.documentElement.setAttribute("data-reduce-motion", "true");
  await mount(true);
  await act(async () => put(5));
  expect(card().getAnimations()).toEqual([]);
  expect(opacity()).toBe(1);
});

it("shows trashed cards in the Trash", async () => {
  put(5);
  await mount(false);
  expect(opacity()).toBe(1);
});
