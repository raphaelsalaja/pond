import type { ExploreLayout } from "@shared/explore-layout";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TIERS } from "./lod";
import { createExploreScene } from "./scene";
import type { ExploreScene } from "./scene";
import type { createThumbnailLoader } from "./thumbnails";

/** Whether the stand-in loader hands out pictures: off, a frame shows only the textures a scene already holds. */
let loading = true;

/** Whether every picture is already decoded in the bitmap cache, which the draw pass uploads in place. */
let warm = false;

/** A plain picture of the tier's size, standing in for a decoded thumbnail. */
function picture(tier: number) {
  const side = TIERS[tier] ?? TIERS[0];
  const canvas = new OffscreenCanvas(side, side);
  canvas.getContext("2d")?.fillRect(0, 0, side, side);
  const image = canvas.transferToImageBitmap();
  return { image, release: () => image.close() };
}

/** A thumbnail loader that answers every want at once with a plain picture of the tier's size, fetching nothing. */
const thumbnails: typeof createThumbnailLoader = ({ onDecoded, onChange }) => {
  const wants: Array<[number, number]> = [];
  const given = new Set<number>();
  return {
    stats: { decodes: 0, decodeMs: 0, failures: 0 },
    drawable: () => true,
    leaseCached: (_card, tier) => (warm ? picture(tier) : null),
    want(card, tier) {
      wants.push([card, tier]);
    },
    pump() {
      const asked = wants.splice(0);
      if (!loading) return;
      for (const [card, tier] of asked) {
        if (given.has(card * 8 + tier)) continue;
        given.add(card * 8 + tier);
        onDecoded(card, tier, picture(tier));
      }
      if (asked.length > 0) onChange();
    },
    cacheStats: () => ({ entries: 0, bytes: 0 }),
    idle: () => true,
    destroy() {},
  };
};

/** A map of Saves in a row of cells, one per id, each with a known square picture. */
function layout(ids: Array<string>): ExploreLayout {
  return {
    scope: "library",
    version: "test",
    ids,
    cols: Int32Array.from(ids, (_, card) => card % 3),
    rows: Int32Array.from(ids, (_, card) => Math.floor(card / 3)),
    aspects: new Float32Array(ids.length).fill(1),
    colors: new Int32Array(ids.length).fill(0x80_80_80),
    waiting: 0,
    arranging: false,
    placing: false,
  };
}

const frame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });

/** Waits until the scene has drawn at least one frame past now. */
async function drawn(scene: ExploreScene): Promise<void> {
  const before = scene.stats().frames;
  await expect.poll(() => scene.stats().frames).toBeGreaterThan(before);
}

describe("Explore scene", () => {
  let canvas: HTMLCanvasElement;
  const scenes: Array<ExploreScene> = [];

  const open = (ids: Array<string>, from?: ExploreScene) => {
    const scene = createExploreScene(canvas, layout(ids), {
      placeholder: [200, 200, 200],
      radius: 8,
      from: from?.handOff(),
      thumbnails,
    });
    scene.resize(canvas.clientWidth, canvas.clientHeight, 1);
    scene.setCamera(from?.camera ?? scene.fit());
    scenes.push(scene);
    return scene;
  };

  beforeEach(() => {
    loading = true;
    warm = false;
    canvas = document.createElement("canvas");
    canvas.style.width = "800px";
    canvas.style.height = "400px";
    document.body.append(canvas);
  });

  afterEach(() => {
    for (const scene of scenes.splice(0)) scene.destroy();
    canvas.remove();
  });

  it("keeps every picture on the map when a refresh adds a Save", async () => {
    const first = open(["a", "b", "c", "d", "e"]);
    await expect.poll(() => first.stats().textured).toBe(5);

    /** From here no picture can arrive: whatever is textured came from the scene before. */
    loading = false;
    const next = open(["a", "b", "c", "d", "e", "f"], first);
    await drawn(next);
    expect(next.stats()).toMatchObject({
      visible: 6,
      textured: 5,
      swatches: 1,
    });
    await frame();
    expect(next.stats().textured).toBe(5);
  });

  it("lets go of the pictures of Saves that left", async () => {
    const first = open(["a", "b", "c", "d"]);
    await expect.poll(() => first.stats().textured).toBe(4);
    const before = first.stats();

    loading = false;
    /** "b" left, so "c" and "d" move down a number, and "e" arrives with no picture yet. */
    const next = open(["a", "c", "d", "e"], first);
    await drawn(next);
    expect(next.stats()).toMatchObject({ textured: 3, swatches: 1 });
    expect(next.stats().textureBytes).toBeLessThan(before.textureBytes);
  });

  it("draws an arriving Save's cached picture in the first frame on the pictures it took over", async () => {
    const first = open(["a", "b", "c", "d", "e"]);
    await expect.poll(() => first.stats().textured).toBe(5);
    const before = first.stats();

    /** No decode can land; only the draw pass's in-place upload of a cached bitmap can texture "f". */
    loading = false;
    warm = true;
    const next = open(["a", "b", "c", "d", "e", "f"], first);
    await drawn(next);
    expect(next.stats()).toMatchObject({ textured: 6, swatches: 0 });
    expect(next.stats().textureBytes).toBeGreaterThan(before.textureBytes);
  });

  it("starts as swatches when there is no scene to take pictures from", async () => {
    const first = open(["a", "b", "c", "d", "e"]);
    await expect.poll(() => first.stats().textured).toBe(5);

    loading = false;
    first.destroy();
    const next = open(["a", "b", "c", "d", "e", "f"]);
    await drawn(next);
    expect(next.stats()).toMatchObject({ textured: 0, swatches: 6 });
  });
});
