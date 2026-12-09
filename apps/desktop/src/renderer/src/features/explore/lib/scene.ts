import type { ExploreLayout } from "@shared/explore-layout";
import { createAtlas } from "./atlas";
import type { Atlas } from "./atlas";
import { decelerate } from "./camera";
import type { MapBounds } from "./camera";
import {
  CARD,
  CELL,
  cellBounds,
  createCardSet,
  fitCamera,
  setAspect,
} from "./cards";
import type { Camera } from "./cards";
import { createGl, FLOATS, PAGE_SIZE } from "./gl";
import type { DrawGroup, Gl, View } from "./gl";
import { cornerRadius, TIERS, tierFor } from "./lod";
import { buildQuadtree } from "./quadtree";
import { createThumbnailLoader } from "./thumbnails";

/** 16 pages of 2048² RGBA8: the 256 MB decoded-texture budget the spike settled on. */
const BUDGET_BYTES = 256 * 1024 * 1024;
/** Uploads are spread over frames, so a burst of finished decodes never costs one long frame. */
const UPLOAD_BYTES_PER_FRAME = 6 * 1024 * 1024;

export interface ExploreStats {
  cards: number;
  frames: number;
  /** Main-thread time of the last frame: culling, tiers, uploads and draw calls. */
  workMs: number;
  visible: number;
  textured: number;
  swatches: number;
  drawCalls: number;
  /** Cards that want a texture, and those drawn below their tier or as a swatch while they wait. */
  wanting: number;
  behind: number;
  decodes: number;
  failures: number;
  uploadBytes: number;
  pages: number;
  textureBytes: number;
  peakTextureBytes: number;
  evictions: number;
  rejected: number;
  /** No decode, upload, Save lookup or frame is pending: the map shows all it can for this camera. */
  settled: boolean;
}

/** A card's picture on screen, in CSS px from the canvas's top-left corner. */
export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Cells for a rearrangement, one per card in the layout's order. */
export interface ExploreArrangement {
  cols: Int32Array;
  rows: Int32Array;
}

/** How far a card outside the focus neighbourhood fades: enough to read as background, not enough to vanish. */
const DIMMED = 0.78;
/** How far a card a filter leaves out fades: a trace of where it sits, so the map keeps its shape. */
const FILTERED = 0.93;

export interface ExploreScene {
  readonly camera: Camera;
  /** Save ids, one per card, in the layout's order. */
  readonly ids: ReadonlyArray<string>;
  /** The world box the cards span. */
  readonly bounds: MapBounds;
  /** The card whose picture is under a point in CSS px from the canvas's top-left, or -1. */
  cardAt(px: number, py: number): number;
  /** The card nearest a point in CSS px, among those whose cell is within `reach` px of it, or -1. */
  nearestCard(px: number, py: number, reach: number): number;
  /** Where a card's picture is drawn for the current camera. */
  cardRect(card: number): ScreenRect;
  /** The camera centred on a card at the given zoom. */
  cameraOn(card: number, zoom: number): Camera;
  /** Each card's width over height as drawn, once its thumbnail has said. */
  aspect(card: number): number;
  setCamera(camera: Camera): void;
  /** The camera that shows the whole map. */
  fit(): Camera;
  /**
   * Calls `step` at the start of every frame, before the map is drawn, until it returns false or the returned cancel
   * runs. Pan, zoom and fly animations drive the camera from here.
   */
  animate(step: (now: number) => boolean): () => void;
  /**
   * Keeps `cards` bright and fades every other card, over `seconds`; null brings the whole map back. The focus
   * neighbourhood uses this.
   */
  highlight(cards: ReadonlyArray<number> | null, seconds?: number): void;
  /**
   * Fades every card whose entry in `shown` is 0 almost away, over `seconds`, without moving anything; null shows every
   * card. Faded cards don't answer `cardAt` or `nearestCard`.
   */
  filter(shown: Uint8Array | null, seconds?: number): void;
  /**
   * Moves every card to another cell over `seconds`, card `i` to `cols[i]`, `rows[i]`; null moves them home to the map.
   * Cards keep their pictures on the way, and `bounds` and `fit` describe the new arrangement from the start.
   */
  arrange(cells: ExploreArrangement | null, seconds?: number): void;
  resize(width: number, height: number, dpr: number): void;
  stats(): ExploreStats;
  destroy(): void;
}

interface Upload {
  card: number;
  tier: number;
  image: ImageBitmap;
}

/** Draws an Explore map on a canvas. It renders only when something changed, so an idle map costs no frames. */
export function createExploreScene(
  canvas: HTMLCanvasElement,
  layout: ExploreLayout,
  {
    placeholder,
    radius,
    decoders = 16,
  }: {
    /** RGB 0–255 for cards with no colour yet. */
    placeholder: readonly [number, number, number];
    /** The Library's card corner radius in CSS px. */
    radius: number;
    decoders?: number;
  },
): ExploreScene {
  const cards = createCardSet(layout, placeholder);
  let tree = buildQuadtree(cards.left, cards.top, CARD);
  /** Each card's cell on the map, where `arrange(null)` sends it back. */
  const homeLeft = Float32Array.from(cards.left);
  const homeTop = Float32Array.from(cards.top);
  /**
   * Per card, how far it has faded, 0 to 1, and how far it's heading: `DIMMED` outside a focus neighbourhood, `FILTERED`
   * when a filter leaves it out, whichever is further.
   */
  const fade = new Float32Array(cards.count);
  let lit: Uint8Array | null = null;
  let shown: Uint8Array | null = null;
  let cancelFade: (() => void) | null = null;
  /** Set while cards travel between arrangements: the tree is stale, so culling scans every card. */
  let moving = false;
  let cancelMove: (() => void) | null = null;
  const maxPages = Math.max(
    TIERS.length,
    Math.floor(BUDGET_BYTES / (PAGE_SIZE * PAGE_SIZE * 4)),
  );
  const newAtlas = () =>
    createAtlas({
      cards: cards.count,
      tiers: TIERS,
      pageSize: PAGE_SIZE,
      maxPages,
    });
  let atlas: Atlas = newAtlas();
  /** Every card as a swatch in world units, the source of the GPU's all-cards buffer. */
  const all = new Float32Array(cards.count * FLOATS);
  for (let card = 0; card < cards.count; card++) write(all, card, card);
  /** Cards whose shape changed since the all-cards buffer was last written. */
  let dirtyLo = cards.count;
  let dirtyHi = 0;
  let gl: Gl | null = openGl();
  const uploads: Array<Upload> = [];
  const loader = createThumbnailLoader({
    ids: cards.ids,
    aspects: cards.aspect,
    maxInFlight: decoders,
    onDecoded: (card, tier, image) => uploads.push({ card, tier, image }),
    onChange: () => invalidate(),
  });

  const visible = new Int32Array(cards.count);
  /** Staging for the cards in view, sized to the most one frame has needed rather than to the map. */
  let capacity = Math.max(1, Math.min(cards.count, 4096));
  let staged = new Float32Array(capacity * FLOATS);
  let stagedPage = new Int16Array(capacity);
  let sorted = new Float32Array(capacity * FLOATS);
  const counts = new Int32Array(maxPages + 1);
  const cursor = new Int32Array(maxPages + 1);
  const groups: Array<DrawGroup> = [];

  let width = canvas.clientWidth || 1;
  let height = canvas.clientHeight || 1;
  let dpr = globalThis.devicePixelRatio || 1;
  let camera: Camera = fitCamera(cards.bounds, width, height);
  let frame = 0;
  let scheduled = 0;
  let destroyed = false;
  const steps = new Set<(now: number) => boolean>();
  const stats: ExploreStats = {
    cards: cards.count,
    frames: 0,
    workMs: 0,
    visible: 0,
    textured: 0,
    swatches: 0,
    drawCalls: 0,
    wanting: 0,
    behind: 0,
    decodes: 0,
    failures: 0,
    uploadBytes: 0,
    pages: 0,
    textureBytes: 0,
    peakTextureBytes: 0,
    evictions: 0,
    rejected: 0,
    settled: false,
  };

  function openGl(): Gl {
    const next = createGl(canvas);
    next.setCards(all);
    dirtyLo = cards.count;
    dirtyHi = 0;
    return next;
  }

  /** Writes one instance: the card's rect in world units, its texture coordinates (zeros for a swatch) and colour. */
  function write(
    out: Float32Array,
    at: number,
    card: number,
    u0 = 0,
    v0 = 0,
    u1 = 0,
    v1 = 0,
  ): void {
    const o = at * FLOATS;
    out[o] = (cards.left[card] ?? 0) + (cards.x[card] ?? 0);
    out[o + 1] = (cards.top[card] ?? 0) + (cards.y[card] ?? 0);
    out[o + 2] = cards.w[card] ?? 0;
    out[o + 3] = cards.h[card] ?? 0;
    out[o + 4] = u0;
    out[o + 5] = v0;
    out[o + 6] = u1;
    out[o + 7] = v1;
    out[o + 8] = cards.rgb[card * 3] ?? 0;
    out[o + 9] = cards.rgb[card * 3 + 1] ?? 0;
    out[o + 10] = cards.rgb[card * 3 + 2] ?? 0;
    out[o + 11] = fade[card] ?? 0;
  }

  /** Rewrites every card's instance, after a change that touches them all. */
  function rewriteAll(): void {
    for (let card = 0; card < cards.count; card++) write(all, card, card);
    dirtyLo = 0;
    dirtyHi = cards.count;
  }

  /** The cards whose cell overlaps a world box, by scanning them all: for frames where the tree is out of date. */
  function scan(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    out: Int32Array,
  ): number {
    let found = 0;
    for (let card = 0; card < cards.count; card++) {
      const left = cards.left[card] ?? 0;
      const top = cards.top[card] ?? 0;
      if (left + CARD < x0 || left > x1 || top + CARD < y0 || top > y1) {
        continue;
      }
      out[found++] = card;
    }
    return found;
  }

  function grow(needed: number): void {
    capacity = Math.min(cards.count, Math.max(needed, capacity * 2));
    staged = new Float32Array(capacity * FLOATS);
    stagedPage = new Int16Array(capacity);
    sorted = new Float32Array(capacity * FLOATS);
  }

  function invalidate(): void {
    if (scheduled || destroyed || !gl) return;
    scheduled = requestAnimationFrame(render);
  }

  function upload(): void {
    if (!gl) return;
    let budget = UPLOAD_BYTES_PER_FRAME;
    while (uploads.length > 0 && budget > 0) {
      const next = uploads.shift();
      if (!next) break;
      const { card, tier, image } = next;
      if (!atlas.has(card, tier)) {
        const placed = atlas.place(
          card,
          tier,
          image.width,
          image.height,
          frame,
        );
        if (placed) {
          gl.ensurePage(placed.slot.page);
          gl.upload(placed.slot.page, placed.slot.x, placed.slot.y, image);
          const bytes = image.width * image.height * 4;
          budget -= bytes;
          stats.uploadBytes += bytes;
          /** The decoded image is the truth about the card's shape; the cell stays where it is. */
          const aspect = image.width / image.height;
          if (Math.abs(aspect - (cards.aspect[card] ?? 0)) > 0.02 * aspect) {
            setAspect(cards, card, aspect);
            write(all, card, card);
            dirtyLo = Math.min(dirtyLo, card);
            dirtyHi = Math.max(dirtyHi, card + 1);
          }
        }
      }
      image.close();
    }
  }

  const view: View = {
    width: 1,
    height: 1,
    dpr: 1,
    x0: 0,
    y0: 0,
    zoom: 1,
    radius: 0,
  };

  function render(now: number): void {
    scheduled = 0;
    if (destroyed || !gl) return;
    let animating = false;
    for (const step of steps) {
      if (step(now)) animating = true;
      else steps.delete(step);
    }
    const began = performance.now();
    frame++;
    upload();

    /** Every card's longest side is CARD, so one zoom gives every card the same tier and corner. */
    const { zoom } = camera;
    const longest = CARD * zoom;
    const tier = tierFor(longest, dpr);
    const x0 = camera.x - width / 2 / zoom;
    const y0 = camera.y - height / 2 / zoom;
    view.width = width;
    view.height = height;
    view.dpr = dpr;
    view.x0 = x0;
    view.y0 = y0;
    view.zoom = zoom;
    view.radius = cornerRadius(longest, radius);
    const shown = (moving ? scan : tree.query)(
      x0,
      y0,
      camera.x + width / 2 / zoom,
      camera.y + height / 2 / zoom,
      visible,
    );

    let textured = 0;
    let wanting = 0;
    let behind = 0;
    if (tier < 0) {
      /** Too small for a picture: the all-cards buffer draws the map in one call, with no work per card. */
      if (dirtyHi > dirtyLo) {
        gl.patchCards(all, dirtyLo, dirtyHi);
        dirtyLo = cards.count;
        dirtyHi = 0;
      }
      stats.drawCalls = gl.drawAll(view);
    } else {
      if (shown > capacity) grow(shown);
      const cx = width / 2;
      const cy = height / 2;
      const size = longest;
      for (let k = 0; k < shown; k++) {
        const card = visible[k] ?? 0;
        const drawable = loader.drawable(card);
        const slot = drawable ? atlas.draw(card, tier, frame) : null;
        if (slot) {
          /** Half a texel in from the image's edge, so linear filtering never reads a neighbouring slot. */
          const u0 = (slot.x + 0.5) / PAGE_SIZE;
          const v0 = (slot.y + 0.5) / PAGE_SIZE;
          write(
            staged,
            k,
            card,
            u0,
            v0,
            u0 + (slot.width - 1) / PAGE_SIZE,
            v0 + (slot.height - 1) / PAGE_SIZE,
          );
          stagedPage[k] = slot.page;
          textured++;
        } else {
          write(staged, k, card);
          stagedPage[k] = -1;
        }
        if (!drawable) continue;
        wanting++;
        if (!slot || slot.tier < tier) {
          behind++;
          /** Distance from the view's centre to the card's cell centre, in CSS px. */
          const sx = ((cards.left[card] ?? 0) - x0) * zoom + size / 2;
          const sy = ((cards.top[card] ?? 0) - y0) * zoom + size / 2;
          loader.want(card, tier, Math.abs(sx - cx) + Math.abs(sy - cy));
        }
      }

      /** Counting sort by page: swatches first, then page 0, 1, … */
      const pages = atlas.stats.pages;
      counts.fill(0);
      for (let k = 0; k < shown; k++) {
        const bucket = (stagedPage[k] ?? -1) + 1;
        counts[bucket] = (counts[bucket] ?? 0) + 1;
      }
      groups.length = 0;
      for (let p = 0, first = 0; p <= pages; p++) {
        const n = counts[p] ?? 0;
        groups.push({ page: p - 1, first, count: n });
        cursor[p] = first;
        first += n;
      }
      for (let k = 0; k < shown; k++) {
        const bucket = (stagedPage[k] ?? -1) + 1;
        const at = cursor[bucket] ?? 0;
        cursor[bucket] = at + 1;
        for (let f = 0; f < FLOATS; f++) {
          sorted[at * FLOATS + f] = staged[k * FLOATS + f] ?? 0;
        }
      }
      stats.drawCalls = gl.draw(view, sorted, shown, groups);
    }
    loader.pump();

    stats.frames = frame;
    stats.workMs = performance.now() - began;
    stats.visible = shown;
    stats.textured = textured;
    stats.swatches = shown - textured;
    stats.wanting = wanting;
    stats.behind = behind;
    if (animating || uploads.length > 0) invalidate();
  }

  function onContextLost(event: Event): void {
    event.preventDefault();
    if (scheduled) cancelAnimationFrame(scheduled);
    scheduled = 0;
    gl = null;
    for (const pending of uploads) pending.image.close();
    uploads.length = 0;
  }

  /** The GPU process restarted: every texture is gone, so start an empty atlas and decode again. */
  function onContextRestored(): void {
    if (destroyed) return;
    gl = openGl();
    atlas = newAtlas();
    invalidate();
  }

  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  /** Hit tests use their own buffer: a query near the whole map can match every card. */
  const probe = new Int32Array(Math.max(1, cards.count));

  /** Cards whose cell box overlaps a square of `reach` CSS px around a point. */
  function near(px: number, py: number, reach: number): number {
    const wx = camera.x + (px - width / 2) / camera.zoom;
    const wy = camera.y + (py - height / 2) / camera.zoom;
    const r = reach / camera.zoom;
    return (moving ? scan : tree.query)(wx - r, wy - r, wx + r, wy + r, probe);
  }

  function cardRect(card: number): ScreenRect {
    const x0 = camera.x - width / 2 / camera.zoom;
    const y0 = camera.y - height / 2 / camera.zoom;
    return {
      left: ((cards.left[card] ?? 0) + (cards.x[card] ?? 0) - x0) * camera.zoom,
      top: ((cards.top[card] ?? 0) + (cards.y[card] ?? 0) - y0) * camera.zoom,
      width: (cards.w[card] ?? 0) * camera.zoom,
      height: (cards.h[card] ?? 0) * camera.zoom,
    };
  }

  /** Fades every card towards where the focus and the filter leave it, over `seconds`. */
  function refade(seconds: number): void {
    cancelFade?.();
    cancelFade = null;
    const from = Float32Array.from(fade);
    const to = new Float32Array(cards.count);
    for (let card = 0; card < cards.count; card++) {
      const dimmed = lit && !lit[card] ? DIMMED : 0;
      to[card] = shown && !shown[card] ? FILTERED : dimmed;
    }
    if (seconds <= 0) {
      fade.set(to);
      rewriteAll();
      invalidate();
      return;
    }
    let began = -1;
    cancelFade = scene.animate((now) => {
      if (began < 0) began = now;
      const t = Math.min(1, (now - began) / 1000 / seconds);
      const e = decelerate(t);
      for (let card = 0; card < cards.count; card++) {
        const f = from[card] ?? 0;
        fade[card] = f + ((to[card] ?? 0) - f) * e;
      }
      rewriteAll();
      if (t < 1) return true;
      cancelFade = null;
      return false;
    });
  }

  const scene: ExploreScene = {
    get camera() {
      return camera;
    },
    ids: cards.ids,
    get bounds() {
      return cards.bounds;
    },
    cardAt(px, py) {
      const found = near(px, py, 0);
      for (let k = 0; k < found; k++) {
        const card = probe[k] ?? 0;
        if (shown && !shown[card]) continue;
        const rect = cardRect(card);
        if (
          px >= rect.left &&
          px <= rect.left + rect.width &&
          py >= rect.top &&
          py <= rect.top + rect.height
        ) {
          return card;
        }
      }
      return -1;
    },
    nearestCard(px, py, reach) {
      const found = near(px, py, reach);
      let best = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let k = 0; k < found; k++) {
        const card = probe[k] ?? 0;
        if (shown && !shown[card]) continue;
        const rect = cardRect(card);
        const distance = Math.hypot(
          rect.left + rect.width / 2 - px,
          rect.top + rect.height / 2 - py,
        );
        if (distance < bestDistance) {
          bestDistance = distance;
          best = card;
        }
      }
      return best;
    },
    cardRect,
    cameraOn(card, zoom) {
      return {
        x: (cards.left[card] ?? 0) + CARD / 2,
        y: (cards.top[card] ?? 0) + CARD / 2,
        zoom,
      };
    },
    aspect(card) {
      return cards.aspect[card] ?? 1;
    },
    setCamera(next) {
      camera = { ...next };
      invalidate();
    },
    fit() {
      return fitCamera(cards.bounds, width, height);
    },
    animate(step) {
      steps.add(step);
      invalidate();
      return () => {
        steps.delete(step);
      };
    },
    highlight(list, seconds = 0) {
      if (list) {
        lit = new Uint8Array(cards.count);
        for (const card of list)
          if (card >= 0 && card < cards.count) lit[card] = 1;
      } else {
        lit = null;
      }
      refade(seconds);
    },
    filter(next, seconds = 0) {
      shown = next;
      refade(seconds);
    },
    arrange(cells, seconds = 0) {
      cancelMove?.();
      cancelMove = null;
      const fromLeft = Float32Array.from(cards.left);
      const fromTop = Float32Array.from(cards.top);
      const toLeft = cells ? new Float32Array(cards.count) : homeLeft;
      const toTop = cells ? new Float32Array(cards.count) : homeTop;
      if (cells) {
        for (let card = 0; card < cards.count; card++) {
          toLeft[card] = (cells.cols[card] ?? 0) * CELL - CARD / 2;
          toTop[card] = (cells.rows[card] ?? 0) * CELL - CARD / 2;
        }
      }
      cards.bounds = cellBounds(toLeft, toTop);
      const settle = () => {
        cards.left.set(toLeft);
        cards.top.set(toTop);
        tree = buildQuadtree(cards.left, cards.top, CARD);
        moving = false;
        rewriteAll();
        invalidate();
      };
      if (seconds <= 0) {
        settle();
        return;
      }
      moving = true;
      let began = -1;
      cancelMove = scene.animate((now) => {
        if (began < 0) began = now;
        const t = Math.min(1, (now - began) / 1000 / seconds);
        if (t >= 1) {
          cancelMove = null;
          settle();
          return false;
        }
        const e = decelerate(t);
        for (let card = 0; card < cards.count; card++) {
          const fl = fromLeft[card] ?? 0;
          const ft = fromTop[card] ?? 0;
          cards.left[card] = fl + ((toLeft[card] ?? 0) - fl) * e;
          cards.top[card] = ft + ((toTop[card] ?? 0) - ft) * e;
        }
        rewriteAll();
        return true;
      });
    },
    resize(nextWidth, nextHeight, nextDpr) {
      width = Math.max(1, nextWidth);
      height = Math.max(1, nextHeight);
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      invalidate();
    },
    stats() {
      return {
        ...stats,
        decodes: loader.stats.decodes,
        failures: loader.stats.failures,
        pages: atlas.stats.pages,
        textureBytes: atlas.stats.bytes,
        peakTextureBytes: atlas.stats.peakBytes,
        evictions: atlas.stats.evictions,
        rejected: atlas.stats.rejected,
        settled: loader.idle() && uploads.length === 0 && scheduled === 0,
      };
    },
    destroy() {
      destroyed = true;
      if (scheduled) cancelAnimationFrame(scheduled);
      scheduled = 0;
      steps.clear();
      loader.destroy();
      for (const pending of uploads) pending.image.close();
      uploads.length = 0;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      gl?.destroy();
      gl = null;
    },
  };
  scene.resize(width, height, dpr);
  return scene;
}
