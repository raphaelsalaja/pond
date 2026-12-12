import { MotionConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { StorageBreakdown } from ".";
import { CACHES_SECTION_ID, INSIGHTS_SECTION_ID } from "../lib/sections";

const BREAKDOWN = {
  items: 600,
  videoCache: 200,
  thumbs: 100,
  meta: 50,
  db: 40,
  other: 10,
};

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

it("moves focus to the list a legend entry scrolls to", async () => {
  await act(async () => {
    root.render(
      <MotionConfig reducedMotion="always">
        <StorageBreakdown breakdown={BREAKDOWN} />
        <section id={INSIGHTS_SECTION_ID} style={{ marginTop: 2000 }}>
          Largest Saves
        </section>
        <section id={CACHES_SECTION_ID} style={{ marginTop: 2000 }}>
          Caches
        </section>
      </MotionConfig>,
    );
  });
  const legend = [...host.querySelectorAll("button")];
  const saves = legend.find((node) => node.textContent?.startsWith("Saves"));
  const caches = legend.find((node) =>
    node.textContent?.startsWith("Video Cache"),
  );
  if (!saves || !caches) throw new Error("Missing legend buttons");

  saves.focus();
  await act(async () => saves.click());
  const insights = document.getElementById(INSIGHTS_SECTION_ID);
  expect(document.activeElement).toBe(insights);
  expect(insights?.getAttribute("tabindex")).toBe("-1");

  await act(async () => caches.click());
  expect(document.activeElement).toBe(
    document.getElementById(CACHES_SECTION_ID),
  );
});
