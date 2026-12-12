import type { ExploreLayout } from "@shared/explore-layout";
import { createAtlas } from "./atlas";
import type { Atlas } from "./atlas";
import type { BitmapLease } from "./bitmap-cache";
import { decelerate } from "./camera";
import type { MapBounds } from "./camera";
import { CARD, cellBounds, createCardSet, fitCamera, setAspect } from "./cards";
import type { Camera } from "./cards";
import { prefersReducedMotion } from "./controls";
import { createGl, FLOATS, PAGE_SIZE } from "./gl";
import type { DrawGroup, Gl, View } from "./gl";
import { loopCatches, loopReach } from "./lasso";
import type { LoopPoint } from "./lasso";
import {
  bulge,
  cardHeight,
  DEPTH,
  FOCAL,
  follow,
  DEFAULT_LENS,
  HOVER_GROW,
  lensStrength,
  perspective,
  stacking,
} from "./lens";
import type { LensSetting } from "./lens";
import type { Bulge } from "./lens";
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
  /** Decoded bitmaps retained for the next Explore open, and their bytes. */
  bitmapCacheEntries: number;
  bitmapCacheBytes: number;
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

/** Where each card's box goes in a rearrangement, its top-left corner in world units, one per card in the layout's order. */
export interface ExploreArrangement {
  left: Float32Array;
  top: Float32Array;
}

/** How far a card outside the focus neighbourhood fades: enough to read as background, not enough to vanish. */
const DIMMED = 0.78;
/** How far a card a filter leaves out fades: all the way, so a search shows only what it found. */
const FILTERED = 1;
/** Per second: how fast the lens catches up with the pointer, opens and closes, and the hovered card rises. */
const POINTER_RATE = 17;
const LENS_OPEN_RATE = 6;
const HOVER_RATE = 18;
/** A rearrangement ends once no card is this far, in world units, from where it is going. */
const ARRIVED = 0.5;
/** Per second: how fast the map's depth follows the Depth setting. */
const DEPTH_RATE = 8;
/** CSS px round a group's cards that still count as over the group. */
const GROUP_PAD = 28;
/** The lens closes to this before it moves to another group. */
const LENS_SWITCH = 0.05;
const EVERYWHERE: [number, number, number, number] = [-1e9, -1e9, 1e9, 1e9];

/** A group's world box, which the lens keeps to while the pointer is over it. */
export interface GroupArea {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ExploreScene {
  readonly camera: Camera;
  /** Save ids, one per card, in the layout's order. */
  readonly ids: ReadonlyArray<string>;
  /** The world box the cards span. */
  readonly bounds: MapBounds;
  /** The card whose picture is drawn under a point in CSS px from the canvas's top-left, lens and all, or -1. */
  cardAt(px: number, py: number): number;
  /**
   * Where the pointer is over the canvas, in CSS px: the lens follows it and the card under it rises. Null when it
   * leaves, or while something else has the map's input.
   */
  pointer(px: number, py: number): void;
  pointerLeft(): void;
  /** The card nearest a point in CSS px, among those whose cell is within `reach` px of it, or -1. */
  nearestCard(px: number, py: number, reach: number): number;
  /** Where a card's picture is drawn for the current camera. */
  cardRect(card: number): ScreenRect;
  /** Where a card's picture is drawn this frame, lens, depth and all. */
  drawnRect(card: number): ScreenRect;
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
   * Fades every card whose entry in `shown` is 0 away, over `seconds`, without moving anything; null shows every
   * card. Faded cards don't answer `cardAt` or `nearestCard`.
   */
  filter(shown: Uint8Array | null, seconds?: number): void;
  /**
   * Moves every card's box to `left[i]`, `top[i]`, each card easing towards its place so it is all but there after
   * `seconds`; a new arrangement on the way picks up from where cards are. Cards keep their pictures on the way, and
   * `bounds` and `fit` describe the new arrangement from the start.
   */
  arrange(places: ExploreArrangement, seconds?: number): void;
  /** How far, in card lengths, cards stand out of the map in 3D, eased over `seconds`; 0 is flat. */
  setDepth(depth: number, seconds?: number): void;
  /** The lens's size in CSS px and how much it grows the card at its centre; a strength of 0 turns it off. */
  setLens(setting: LensSetting): void;
  /** Rings `cards` as the lasso's catch, or clears the ring with null. */
  select(cards: ReadonlyArray<number> | null): void;
  /** The shown cards a closed loop of screen points catches, by where each is drawn. */
  cardsIn(loop: ReadonlyArray<LoopPoint>): Array<number>;
  /**
   * The groups the map is set out in, or null for one figure. While there are groups, the lens works only in the group
   * under the pointer.
   */
  setGroups(areas: ReadonlyArray<GroupArea> | null): void;
  /** The group under the pointer, or -1. */
  hoveredGroup(): number;
  /** Where a group's box is on screen, `GROUP_PAD` and all, or null for one that doesn't exist. */
  groupRect(group: number): ScreenRect | null;
  /** The group whose box, `GROUP_PAD` and all, holds a point in CSS px, or -1. */
  groupAt(px: number, py: number): number;
  resize(width: number, height: number, dpr: number): void;
  stats(): ExploreStats;
  /**
   * Ends the scene like `destroy`, but keeps its GL context and the textures it uploaded for the next scene on the same
   * canvas, given as `from`: cards still on the new map keep their pictures rather than starting again as swatches.
   */
  handOff(): SceneHandOff;
  destroy(): void;
}

/** What a scene leaves the next one on its canvas: its GL context, its textures and which Save each belongs to. */
export interface SceneHandOff {
  gl: Gl | null;
  atlas: Atlas;
  ids: ReadonlyArray<string>;
  /** Each card's aspect as its decoded picture showed it, which the textures are drawn at. */
  aspect: Float32Array;
  frame: number;
}

/** What one staged pass drew: cards with a picture, cards that want one, and those still below the tier they want. */
interface Tally {
  textured: number;
  wanting: number;
  behind: number;
}

interface Upload {
  card: number;
  tier: number;
  image: BitmapLease;
}

/** Draws an Explore map on a canvas. It renders only when something changed, so an idle map costs no frames. */
export function createExploreScene(
  canvas: HTMLCanvasElement,
  layout: ExploreLayout,
  {
    placeholder,
    accent = [0, 0.47, 0.84],
    radius,
    decoders = 16,
    from,
    thumbnails = createThumbnailLoader,
  }: {
    /** RGB 0–255 for cards with no colour yet. */
    placeholder: readonly [number, number, number];
    /** RGB 0–1 for the ring round cards the lasso caught. */
    accent?: readonly [number, number, number];
    /** The Library's card corner radius in CSS px. */
    radius: number;
    decoders?: number;
    /** The last scene on this canvas, whose textures the cards still on the map keep. */
    from?: SceneHandOff;
    /** Where cards get their pictures: Saves' own thumbnails, unless a test draws its own. */
    thumbnails?: typeof createThumbnailLoader;
  },
): ExploreScene {
  const cards = createCardSet(layout, placeholder);
  /** Each card the last scene drew, by its number there, and its number here or -1. */
  const kept = from?.gl ? renumbering(from.ids, cards.ids) : null;
  if (from && kept) {
    /** A textured card keeps the shape its picture gave it, since no upload will come to set it again. */
    for (const [card, to] of kept.entries()) {
      if (to >= 0 && TIERS.some((_, tier) => from.atlas.has(card, tier)))
        setAspect(cards, to, from.aspect[card] ?? 0);
    }
  }
  /** Each card's height out of the map, -1 to 1. */
  const heights = Float32Array.from({ length: cards.count }, (_, card) =>
    cardHeight(card),
  );
  /** Card lengths a card at height 1 stands out of the map, and where the Depth setting is taking it. */
  let depth = 0;
  let depthTo = 0;
  let cancelDepth: (() => void) | null = null;
  let areas: ReadonlyArray<GroupArea> | null = null;
  /** The group under the pointer, and the one the lens is in. */
  let pointedGroup = -1;
  let lensGroup = -1;
  let tree = buildQuadtree(cards.left, cards.top, CARD);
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
  if (from && kept) from.atlas.renumber(kept, cards.count);
  let atlas: Atlas = from && kept ? from.atlas : newAtlas();
  /** 1 for each card the lasso caught. */
  const caught = new Uint8Array(cards.count);
  /** Every card as a swatch in world units, the source of the GPU's all-cards buffer. */
  const all = new Float32Array(cards.count * FLOATS);
  for (let card = 0; card < cards.count; card++) write(all, card, card);
  /** Cards whose shape changed since the all-cards buffer was last written. */
  let dirtyLo = cards.count;
  let dirtyHi = 0;
  let gl: Gl | null = openGl(from?.gl ?? undefined);
  const uploads: Array<Upload> = [];
  const uploadQueued = new Set<number>();
  const loader = thumbnails({
    ids: cards.ids,
    aspects: cards.aspect,
    maxInFlight: decoders,
    onDecoded: (card, tier, image) => {
      uploadQueued.add(card * 8 + tier);
      uploads.push({ card, tier, image });
    },
    onChange: () => invalidate(),
  });

  const visible = new Int32Array(cards.count);
  /** The cards near the lens, when the map is drawn as swatches. */
  const lensCards = new Int32Array(cards.count);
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
  /** The pointer over the canvas in CSS px, or null. */
  let pointer: { x: number; y: number } | null = null;
  /** The lens's centre in CSS px, trailing the pointer, how far it has opened, and its strength this frame. */
  const lensAt = { x: 0, y: 0 };
  let lensOpen = 0;
  let lens = 0;
  /** The card that rises under the pointer, and how far it has risen. */
  let hovered = -1;
  let hoverRise = 0;
  let lastFrame = -1;
  const shift: Bulge = { dx: 0, dy: 0, scale: 1, lift: 0 };
  /** Carried over with the atlas, which marks slots with the frame that last drew them. */
  let frame = from?.gl ? from.frame : 0;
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
    bitmapCacheEntries: 0,
    bitmapCacheBytes: 0,
    settled: false,
  };

  function openGl(next: Gl = createGl(canvas)): Gl {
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
    out[o + 12] = heights[card] ?? 0;
    out[o + 13] = caught[card] ?? 0;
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

  /**
   * The frame's remaining texture-upload bytes, reset at the top of every render. Queued decodes and cache hits the
   * draw pass uploads in place share it, so a burst of either never costs one long frame.
   */
  let uploadBudget = UPLOAD_BYTES_PER_FRAME;

  /** Places the lease's image in the atlas and uploads it; true when the card can now draw the tier. */
  function placeUpload(
    card: number,
    tier: number,
    lease: BitmapLease,
  ): boolean {
    if (!gl || atlas.has(card, tier)) return false;
    const image = lease.image;
    const placed = atlas.place(card, tier, image.width, image.height, frame);
    if (!placed) return false;
    gl.ensurePage(placed.slot.page);
    gl.upload(placed.slot.page, placed.slot.x, placed.slot.y, image);
    const bytes = image.width * image.height * 4;
    uploadBudget -= bytes;
    stats.uploadBytes += bytes;
    /** The decoded image is the truth about the card's shape; the cell stays where it is. */
    const aspect = image.width / image.height;
    if (Math.abs(aspect - (cards.aspect[card] ?? 0)) > 0.02 * aspect) {
      setAspect(cards, card, aspect);
      write(all, card, card);
      dirtyLo = Math.min(dirtyLo, card);
      dirtyHi = Math.max(dirtyHi, card + 1);
    }
    return true;
  }

  function upload(): void {
    if (!gl) return;
    while (uploads.length > 0 && uploadBudget > 0) {
      const next = uploads.shift();
      if (!next) break;
      const { card, tier, image: lease } = next;
      uploadQueued.delete(card * 8 + tier);
      try {
        placeUpload(card, tier, lease);
      } finally {
        lease.release();
      }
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
    lensX: 0,
    lensY: 0,
    lens: 0,
    hoverX: 0,
    hoverY: 0,
    hover: 0,
    lensBox: EVERYWHERE,
    lensSetting: DEFAULT_LENS,
    accent,
    depth: 0,
    focal: 1,
  };

  /** The eye's distance from the map, and how far a card at height 1 stands out of it, both in CSS px. */
  function focal(): number {
    return height * FOCAL;
  }
  function rise(): number {
    return depth * CARD * camera.zoom;
  }

  /**
   * The world box of cards that can be drawn within `reach` CSS px of a point: with depth, a far card is drawn nearer
   * the middle of the view than its cell is, and a near one further out.
   */
  function reachBox(
    px: number,
    py: number,
    reach: number,
  ): [number, number, number, number] {
    const eye = focal();
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const s of [perspective(-rise(), eye), perspective(rise(), eye)]) {
      for (const [dx, dy] of [
        [-reach, -reach],
        [reach, reach],
      ] as const) {
        const sx = width / 2 + (px + dx - width / 2) / s;
        const sy = height / 2 + (py + dy - height / 2) / s;
        x0 = Math.min(x0, sx);
        y0 = Math.min(y0, sy);
        x1 = Math.max(x1, sx);
        y1 = Math.max(y1, sy);
      }
    }
    const z = camera.zoom;
    return [
      camera.x + (x0 - width / 2) / z,
      camera.y + (y0 - height / 2) / z,
      camera.x + (x1 - width / 2) / z,
      camera.y + (y1 - height / 2) / z,
    ];
  }

  /**
   * The lens's effect on a card this frame, and the card's height: the hovered card above every other, then by how far
   * the lens raised it.
   */
  function lensed(card: number): number {
    const x0 = camera.x - width / 2 / camera.zoom;
    const y0 = camera.y - height / 2 / camera.zoom;
    const cx =
      ((cards.left[card] ?? 0) + (cards.x[card] ?? 0) - x0) * camera.zoom +
      ((cards.w[card] ?? 0) * camera.zoom) / 2;
    const cy =
      ((cards.top[card] ?? 0) + (cards.y[card] ?? 0) - y0) * camera.zoom +
      ((cards.h[card] ?? 0) * camera.zoom) / 2;
    const z = heights[card] ?? 0;
    const s = perspective(z * rise(), focal());
    const px = width / 2 + (cx - width / 2) * s;
    const py = height / 2 + (cy - height / 2) * s;
    const box = lensBox();
    const mx = (cards.left[card] ?? 0) + CARD / 2;
    const my = (cards.top[card] ?? 0) + CARD / 2;
    const boxed = mx >= box[0] && my >= box[1] && mx <= box[2] && my <= box[3];
    bulge(
      px - lensAt.x,
      py - lensAt.y,
      boxed ? lens : 0,
      shift,
      view.lensSetting,
    );
    shift.dx += px - cx;
    shift.dy += py - cy;
    shift.scale *= s;
    if (card === hovered && hoverRise > 0) {
      shift.scale *= 1 + hoverRise * HOVER_GROW;
      return 2;
    }
    return stacking(shift.lift, z, depth);
  }

  /** The world box the lens works in: the group it's in, or anywhere when the map isn't in groups. */
  function lensBox(): [number, number, number, number] {
    const area = areas && lensGroup >= 0 ? areas[lensGroup] : null;
    return area ? [area.minX, area.minY, area.maxX, area.maxY] : EVERYWHERE;
  }

  function groupRect(group: number): ScreenRect | null {
    const area = areas?.[group];
    if (!area) return null;
    const x0 = camera.x - width / 2 / camera.zoom;
    const y0 = camera.y - height / 2 / camera.zoom;
    return {
      left: (area.minX - x0) * camera.zoom - GROUP_PAD,
      top: (area.minY - y0) * camera.zoom - GROUP_PAD,
      width: (area.maxX - area.minX) * camera.zoom + GROUP_PAD * 2,
      height: (area.maxY - area.minY) * camera.zoom + GROUP_PAD * 2,
    };
  }

  function groupAt(px: number, py: number): number {
    if (!areas) return -1;
    for (let group = 0; group < areas.length; group++) {
      const rect = groupRect(group);
      if (!rect) continue;
      if (
        px >= rect.left &&
        py >= rect.top &&
        px <= rect.left + rect.width &&
        py <= rect.top + rect.height
      ) {
        return group;
      }
    }
    return -1;
  }

  /** Moves the lens and the hovered card on by one frame; true while either is still on its way. */
  function stepLens(now: number): boolean {
    const seconds = lastFrame < 0 ? 0 : Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    const still = prefersReducedMotion();
    let busy = false;
    const group = pointer ? groupAt(pointer.x, pointer.y) : -1;
    if (group !== pointedGroup) {
      pointedGroup = group;
      busy = true;
    }
    /** In groups, the lens closes over the gaps and closes before it opens again in another group. */
    if (pointedGroup !== lensGroup && (lensOpen <= LENS_SWITCH || still)) {
      lensGroup = pointedGroup;
    }
    const inGroup = !areas || (pointedGroup >= 0 && pointedGroup === lensGroup);
    const open = pointer && !still && inGroup ? 1 : 0;
    if (pointer) {
      if (lensOpen === 0) {
        lensAt.x = pointer.x;
        lensAt.y = pointer.y;
      } else {
        const k = follow(POINTER_RATE, seconds);
        lensAt.x += (pointer.x - lensAt.x) * k;
        lensAt.y += (pointer.y - lensAt.y) * k;
        busy ||= Math.hypot(pointer.x - lensAt.x, pointer.y - lensAt.y) > 0.25;
      }
    }
    lensOpen +=
      (open - lensOpen) * (still ? 1 : follow(LENS_OPEN_RATE, seconds));
    if (Math.abs(open - lensOpen) < 0.002) lensOpen = open;
    else busy = true;
    lens = lensOpen * lensStrength(CARD * camera.zoom);
    if (lensOpen === 0 && pointedGroup !== lensGroup) busy = true;

    const under = pointer ? scene.cardAt(pointer.x, pointer.y) : -1;
    if (under >= 0 && under !== hovered) {
      hovered = under;
      hoverRise = 0;
    }
    const rise = under >= 0 && under === hovered ? 1 : 0;
    hoverRise += (rise - hoverRise) * (still ? 1 : follow(HOVER_RATE, seconds));
    if (Math.abs(rise - hoverRise) < 0.002) {
      hoverRise = rise;
      if (rise === 0) hovered = -1;
    } else {
      busy = true;
    }
    return busy;
  }

  /**
   * Draws `count` cards from `list`, each from the best texture the atlas has for its size this frame, lens and all, and
   * asks for a better one when it falls short; with `over`, on top of what the frame already drew.
   */
  function stage(list: Int32Array, count: number, over: boolean): Tally {
    if (!gl) return { textured: 0, wanting: 0, behind: 0 };
    if (count > capacity) grow(count);
    const { zoom } = camera;
    const longest = CARD * zoom;
    const x0 = camera.x - width / 2 / zoom;
    const y0 = camera.y - height / 2 / zoom;
    const cx = width / 2;
    const cy = height / 2;
    let textured = 0;
    let wanting = 0;
    let behind = 0;
    for (let k = 0; k < count; k++) {
      const card = list[k] ?? 0;
      lensed(card);
      const tier = tierFor(longest * shift.scale, dpr);
      const drawable = tier >= 0 && loader.drawable(card);
      let slot = drawable ? atlas.draw(card, tier, frame) : null;
      if (
        drawable &&
        (!slot || slot.tier < tier) &&
        !uploadQueued.has(card * 8 + tier)
      ) {
        /**
         * A bitmap the cache already holds uploads in place, so a warm card is textured in the frame that first wants
         * it rather than flashing its swatch for one. The atlas's clock never evicts a slot drawn this frame or the
         * last, and every textured write above came from `atlas.draw` this frame, so placing here can't pull a texture
         * the frame is about to read. Misses and over-budget hits fall through to the want queue as before.
         */
        const hit = loader.leaseCached(card, tier);
        if (hit) {
          try {
            if (
              hit.image.width * hit.image.height * 4 <= uploadBudget &&
              placeUpload(card, tier, hit)
            ) {
              slot = atlas.draw(card, tier, frame);
            }
          } finally {
            hit.release();
          }
        }
      }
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
        if (!uploadQueued.has(card * 8 + tier)) {
          /** Distance from the view's centre to the card's cell centre, in CSS px. */
          const sx = ((cards.left[card] ?? 0) - x0) * zoom + longest / 2;
          const sy = ((cards.top[card] ?? 0) - y0) * zoom + longest / 2;
          loader.want(card, tier, Math.abs(sx - cx) + Math.abs(sy - cy));
        }
      }
    }

    /** Counting sort by page: swatches first, then page 0, 1, … */
    const pages = atlas.stats.pages;
    counts.fill(0);
    for (let k = 0; k < count; k++) {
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
    for (let k = 0; k < count; k++) {
      const bucket = (stagedPage[k] ?? -1) + 1;
      const at = cursor[bucket] ?? 0;
      cursor[bucket] = at + 1;
      for (let f = 0; f < FLOATS; f++) {
        sorted[at * FLOATS + f] = staged[k * FLOATS + f] ?? 0;
      }
    }
    const calls = gl.draw(view, sorted, count, groups, over);
    stats.drawCalls = over ? stats.drawCalls + calls : calls;
    return { textured, wanting, behind };
  }

  function render(now: number): void {
    scheduled = 0;
    if (destroyed || !gl) return;
    let animating = false;
    for (const step of steps) {
      if (step(now)) animating = true;
      else steps.delete(step);
    }
    if (stepLens(now)) animating = true;
    const began = performance.now();
    frame++;
    uploadBudget = UPLOAD_BYTES_PER_FRAME;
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
    view.lensX = lensAt.x;
    view.lensY = lensAt.y;
    view.lens = lens;
    view.hoverX =
      hovered >= 0 ? (cards.left[hovered] ?? 0) + (cards.x[hovered] ?? 0) : 0;
    view.hoverY =
      hovered >= 0 ? (cards.top[hovered] ?? 0) + (cards.y[hovered] ?? 0) : 0;
    view.hover = hovered >= 0 ? hoverRise : 0;
    view.lensBox = lensBox();
    view.depth = rise();
    view.focal = focal();
    /** A card just past the view's edge can grow into it under the lens, and a far card is drawn nearer the middle. */
    const margin = lens > 0 ? CARD : 0;
    const spread = 1 / perspective(-rise(), focal());
    const shown = (moving ? scan : tree.query)(
      camera.x - (width / 2 / zoom) * spread - margin,
      camera.y - (height / 2 / zoom) * spread - margin,
      camera.x + (width / 2 / zoom) * spread + margin,
      camera.y + (height / 2 / zoom) * spread + margin,
      visible,
    );

    let tally: Tally = { textured: 0, wanting: 0, behind: 0 };
    if (tier < 0) {
      /** Too small for a picture: the all-cards buffer draws the map in one call, with no work per card. */
      if (dirtyHi > dirtyLo) {
        gl.patchCards(all, dirtyLo, dirtyHi);
        dirtyLo = cards.count;
        dirtyHi = 0;
      }
      stats.drawCalls = gl.drawAll(view);
      if (lens > 0) {
        /** Cards the lens grows past the swatch size get their pictures, drawn over their swatches. */
        const near = (moving ? scan : tree.query)(
          ...reachBox(lensAt.x, lensAt.y, view.lensSetting.radius),
          lensCards,
        );
        let picked = 0;
        for (let k = 0; k < near; k++) {
          const card = lensCards[k] ?? 0;
          lensed(card);
          if (tierFor(longest * shift.scale, dpr) >= 0)
            lensCards[picked++] = card;
        }
        if (picked > 0) tally = stage(lensCards, picked, true);
      }
    } else {
      tally = stage(visible, shown, false);
    }
    loader.pump();

    stats.frames = frame;
    stats.workMs = performance.now() - began;
    stats.visible = shown;
    stats.textured = tally.textured;
    stats.swatches = shown - tally.textured;
    stats.wanting = tally.wanting;
    stats.behind = tally.behind;
    if (animating || uploads.length > 0) invalidate();
  }

  function onContextLost(event: Event): void {
    event.preventDefault();
    if (scheduled) cancelAnimationFrame(scheduled);
    scheduled = 0;
    gl = null;
    for (const pending of uploads) pending.image.release();
    uploads.length = 0;
    uploadQueued.clear();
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
    return (moving ? scan : tree.query)(...reachBox(px, py, reach), probe);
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

  function drawnRect(card: number): ScreenRect {
    lensed(card);
    const rect = cardRect(card);
    const w = rect.width * shift.scale;
    const h = rect.height * shift.scale;
    return {
      left: rect.left + rect.width / 2 + shift.dx - w / 2,
      top: rect.top + rect.height / 2 + shift.dy - h / 2,
      width: w,
      height: h,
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
      /** The lens can carry a card's picture away from its cell, and the hovered card is a little larger than its own. */
      const found = near(
        px,
        py,
        lens > 0 ? view.lensSetting.radius : CARD * camera.zoom * HOVER_GROW,
      );
      let best = -1;
      let bestHeight = -1;
      for (let k = 0; k < found; k++) {
        const card = probe[k] ?? 0;
        if (shown && !shown[card]) continue;
        const { left, top, width: w, height: h } = drawnRect(card);
        const height = lensed(card);
        if (px < left || px > left + w || py < top || py > top + h) continue;
        /** Of cards drawn at one height, the later is on top. */
        if (height > bestHeight || (height === bestHeight && card > best)) {
          best = card;
          bestHeight = height;
        }
      }
      return best;
    },
    pointer(px, py) {
      pointer = { x: px, y: py };
      invalidate();
    },
    pointerLeft() {
      if (!pointer) return;
      pointer = null;
      invalidate();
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
    drawnRect,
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
    select(list) {
      caught.fill(0);
      for (const card of list ?? [])
        if (card >= 0 && card < cards.count) caught[card] = 1;
      rewriteAll();
      invalidate();
    },
    cardsIn(loop) {
      if (loop.length < 3) return [];
      const { x, y, reach } = loopReach(loop);
      const found = near(x, y, reach + view.lensSetting.radius);
      const out: Array<number> = [];
      for (let k = 0; k < found; k++) {
        const card = probe[k] ?? 0;
        if (shown && !shown[card]) continue;
        if (loopCatches(loop, drawnRect(card))) out.push(card);
      }
      return out;
    },
    setLens(setting) {
      view.lensSetting = setting;
      invalidate();
    },
    setDepth(next, seconds = 0) {
      depthTo = Math.min(DEPTH.max, Math.max(DEPTH.min, next));
      cancelDepth?.();
      cancelDepth = null;
      if (seconds <= 0) {
        depth = depthTo;
        invalidate();
        return;
      }
      let last = -1;
      cancelDepth = scene.animate((now) => {
        const k = follow(
          DEPTH_RATE,
          last < 0 ? 1 / 60 : Math.min(0.1, (now - last) / 1000),
        );
        last = now;
        depth += (depthTo - depth) * k;
        if (Math.abs(depthTo - depth) > 0.005) return true;
        depth = depthTo;
        cancelDepth = null;
        return false;
      });
    },
    setGroups(next) {
      areas = next && next.length > 0 ? next : null;
      pointedGroup = -1;
      lensGroup = -1;
      invalidate();
    },
    hoveredGroup() {
      return pointedGroup;
    },
    groupRect,
    groupAt,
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
    arrange(places, seconds = 0) {
      cancelMove?.();
      cancelMove = null;
      const toLeft = Float32Array.from(places.left);
      const toTop = Float32Array.from(places.top);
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
      /** A follow at this rate covers 95% of the way in `seconds`. */
      const rate = 3 / seconds;
      let last = -1;
      cancelMove = scene.animate((now) => {
        const k = follow(
          rate,
          last < 0 ? 1 / 60 : Math.min(0.1, (now - last) / 1000),
        );
        last = now;
        let farthest = 0;
        for (let card = 0; card < cards.count; card++) {
          const left = cards.left[card] ?? 0;
          const top = cards.top[card] ?? 0;
          const dl = (toLeft[card] ?? 0) - left;
          const dt = (toTop[card] ?? 0) - top;
          cards.left[card] = left + dl * k;
          cards.top[card] = top + dt * k;
          farthest = Math.max(farthest, Math.abs(dl), Math.abs(dt));
        }
        if (farthest < ARRIVED) {
          cancelMove = null;
          settle();
          return false;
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
        bitmapCacheEntries: loader.cacheStats().entries,
        bitmapCacheBytes: loader.cacheStats().bytes,
        settled: loader.idle() && uploads.length === 0 && scheduled === 0,
      };
    },
    handOff() {
      const kept = gl;
      gl = null;
      scene.destroy();
      return { gl: kept, atlas, ids: cards.ids, aspect: cards.aspect, frame };
    },
    destroy() {
      destroyed = true;
      if (scheduled) cancelAnimationFrame(scheduled);
      scheduled = 0;
      steps.clear();
      loader.destroy();
      for (const pending of uploads) pending.image.release();
      uploads.length = 0;
      uploadQueued.clear();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      gl?.destroy();
      gl = null;
    },
  };
  scene.resize(width, height, dpr);
  return scene;
}

/** For each Save the last map drew, by its card number there, its card number on this map, or -1 once it has left. */
function renumbering(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
): Int32Array {
  const now = new Map(after.map((id, card) => [id, card]));
  return Int32Array.from(before, (id) => now.get(id) ?? -1);
}
