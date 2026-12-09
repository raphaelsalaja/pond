import { act } from "react";
import type React from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Card } from "./";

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

const RADII = [0, 4, 6, 12, 24];

interface RadiusStyle extends React.CSSProperties {
  "--card-radius": string;
}

async function renderCard(radius: number) {
  const style: RadiusStyle = { "--card-radius": `${radius}px` };
  await act(async () =>
    root.render(
      <ul style={style}>
        <Card.Root selected>
          <Card.Media style={{ width: 200, height: 150 }}>
            <Card.Overlay
              model={{
                type: { label: "PNG", kind: "image" },
                source: null,
                fileCount: 3,
              }}
            />
          </Card.Media>
        </Card.Root>
      </ul>,
    ),
  );
  const media = host.querySelector<HTMLElement>("li > div");
  const badge = host.querySelector<HTMLElement>('[aria-label="Type: PNG"]');
  const count = host.querySelector<HTMLElement>('[role="status"]');
  if (!media || !badge || !count) throw new Error("card parts missing");
  return { media, badge, count };
}

function px(value: string): number {
  return Number.parseFloat(value);
}

describe("selected card corners", () => {
  it.each(RADII)(
    "draws the ring concentric with a %ipx card",
    async (radius) => {
      const { media } = await renderCard(radius);
      const ring = getComputedStyle(media, "::before");
      const offset = -px(ring.top);

      expect(offset).toBeGreaterThan(0);
      expect(px(ring.borderTopLeftRadius)).toBe(radius + offset);
    },
  );

  it.each(RADII)(
    "rounds the inset badges concentric with a %ipx card",
    async (radius) => {
      const { media, badge, count } = await renderCard(radius);
      const box = media.getBoundingClientRect();

      const badgeInset = badge.getBoundingClientRect().left - box.left;
      expect(badgeInset).toBeGreaterThan(0);
      expect(px(getComputedStyle(badge).borderTopLeftRadius)).toBe(
        Math.max(0, radius - badgeInset),
      );

      const countInset = box.bottom - count.getBoundingClientRect().bottom;
      expect(countInset).toBe(badgeInset);
      expect(px(getComputedStyle(count).borderBottomLeftRadius)).toBe(
        Math.max(0, radius - countInset),
      );
    },
  );
});
