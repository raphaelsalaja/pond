import {
  buildOriginalMediaUnits,
  cardThumbnailUrl,
  exactThumbUrlFor,
  pickCardUnit,
  previewUrlFor,
  shouldBlurSensitiveThumbnail,
} from "@/features/saves/media";
import { normalise, SavePatchesSchema } from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import { resolveCurrentTheme } from "@/shared/hooks/use-resolved-theme";
import { getPrefsSnapshot } from "@/shared/state/prefs";
import { createBitmapCache } from "./bitmap-cache";
import type { BitmapLease } from "./bitmap-cache";
import { TIERS } from "./lod";

/** Explore reads Saves straight from main rather than through the pool, so a 100,000-card map never fills it. */
const RESOLVE_BATCH = 250;
/** Save-to-media lookups are tiny closures; this cap keeps even a 100,000-card library bounded. */
const SOURCE_CACHE_LIMIT = 20_000;
/**
 * Decoded overview bitmaps worth keeping between Explore opens. At the 32 px tier this holds about 6,000 square cards;
 * most cards are wider or taller than square, and the 16 px tier holds four times as many.
 */
const BITMAP_CACHE_BYTES = 24 * 1024 * 1024;
const BITMAP_CACHE_IDLE_MS = 10 * 60_000;
/** Opening reads the small tiers; close-up textures are few enough to decode when the camera asks for them. */
const BITMAP_CACHE_MAX_SIDE = 128;
/** The largest rendered thumbnail the card view asks for, as the Library's media URLs already cap it. */
const DETAIL_THUMB_MAX = 1536;

/** How to ask for a card's image at a given width in device px, or null when the card stays a swatch. */
type Source = ((devicePx: number) => string) | null;

function blurred(save: Save): boolean {
  const ai = getPrefsSnapshot()?.ai;
  return shouldBlurSensitiveThumbnail(
    Boolean(ai?.enableSensitiveContent && ai.blurSensitiveThumbnails),
    save.sensitiveScore,
  );
}

function sizedThumbUrl(url: string, devicePx: number): string {
  return exactThumbUrlFor(
    url,
    Math.min(Math.round(devicePx), DETAIL_THUMB_MAX),
  );
}

function sizedPreviewUrl(url: string, devicePx: number): string {
  return previewUrlFor(url, Math.min(Math.round(devicePx), DETAIL_THUMB_MAX));
}

function sourceFor(save: Save): Source {
  if (blurred(save) || cardThumbnailUrl(save) === null) return null;
  const unit = pickCardUnit(save);
  if (!unit) return null;
  if (unit.isVideo) {
    const poster = unit.posterUrl;
    return poster ? (px) => sizedThumbUrl(poster, px) : null;
  }
  if (unit.requiresGeneratedPreview) {
    return (px) => sizedPreviewUrl(unit.url, px);
  }
  return (px) => sizedThumbUrl(unit.url, px);
}

interface SourceCacheEntry {
  key: string;
  source: Source;
}

/** Resolved media choices by Save id. Unlike bitmaps, these are just small closures over the picked file URL. */
const sourceCache = new Map<string, SourceCacheEntry>();
let listeningForSaveChanges = false;

/** The theme and media preferences that can change which file a card shows. */
function sourceSettingsKey(): string {
  const prefs = getPrefsSnapshot();
  const ai = prefs?.ai;
  return [
    resolveCurrentTheme(),
    prefs?.preferences?.tweetCover ?? "",
    ai?.enableSensitiveContent ? "1" : "0",
    ai?.blurSensitiveThumbnails ? "1" : "0",
  ].join("|");
}

function readSourceCache(id: string, key: string): Source | undefined {
  const hit = sourceCache.get(id);
  if (!hit || hit.key !== key) return undefined;
  sourceCache.delete(id);
  sourceCache.set(id, hit);
  return hit.source;
}

function writeSourceCache(id: string, key: string, source: Source): void {
  sourceCache.delete(id);
  sourceCache.set(id, { key, source });
  while (sourceCache.size > SOURCE_CACHE_LIMIT) {
    const oldest = sourceCache.keys().next().value;
    if (!oldest) break;
    sourceCache.delete(oldest);
  }
}

/** Explore is often opened for a few seconds at a time; sync actions invalidate rows even while it is closed. */
function listenForSaveChanges(): void {
  if (listeningForSaveChanges || !window.pond?.onSyncAction) return;
  listeningForSaveChanges = true;
  window.pond.onSyncAction((action) => {
    if (action.modelName === "save") sourceCache.delete(action.modelId);
  });
}

const bitmapCache = createBitmapCache({
  maxBytes: BITMAP_CACHE_BYTES,
  idleMs: BITMAP_CACHE_IDLE_MS,
});
/** Decodes already running when one Explore closes finish into the cache, so reopening never starts that work twice. */
const pendingBitmaps = new Map<string, Promise<void>>();

function cacheKey(url: string, side: number): string {
  return `${side}:${url}`;
}

function cacheable(url: string, side: number): boolean {
  /** Versionless media can change under the same pond:// URL, so only immutable file URLs may outlive the scene. */
  return side <= BITMAP_CACHE_MAX_SIDE && /[?&]v=/.test(url);
}

function uncachedLease(image: ImageBitmap): BitmapLease {
  let released = false;
  return {
    image,
    release() {
      if (released) return;
      released = true;
      image.close();
    },
  };
}

function cachedBitmap(url: string, side: number): BitmapLease | null {
  return cacheable(url, side) ? bitmapCache.get(cacheKey(url, side)) : null;
}

interface AcquiredBitmap {
  lease: BitmapLease;
  /** True when no new decode ran for this card: either a direct hit or a share of one already running. */
  reused: boolean;
}

async function acquireBitmap(
  url: string,
  side: number,
  aspect: number,
  signal: AbortSignal,
): Promise<AcquiredBitmap> {
  if (!cacheable(url, side)) {
    const image = await decode(url, side, aspect, signal);
    return { lease: uncachedLease(image), reused: false };
  }

  const key = cacheKey(url, side);
  for (;;) {
    const hit = cachedBitmap(url, side);
    if (hit) return { lease: hit, reused: true };

    let pending = pendingBitmaps.get(key);
    let started = false;
    let firstLease: BitmapLease | null = null;
    if (!pending) {
      started = true;
      pending = decode(url, side, aspect).then((image) => {
        firstLease = bitmapCache.putLeased(key, image);
      });
      pendingBitmaps.set(key, pending);
      const forget = () => {
        if (pendingBitmaps.get(key) === pending) pendingBitmaps.delete(key);
      };
      pending.then(forget, forget);
    }
    await pending;
    if (firstLease) return { lease: firstLease, reused: !started };
    const lease = bitmapCache.get(key);
    if (lease) return { lease, reused: !started };
  }
}

/** The video the card plays: the card's own when it is one, else the Save's first, as the Library plays on hover. */
function videoFor(save: Save): string | null {
  if (blurred(save)) return null;
  const card = pickCardUnit(save);
  if (card?.isVideo) return card.url;
  return (
    buildOriginalMediaUnits(save).find((unit) => unit.isVideo)?.url ?? null
  );
}

interface ReadCard {
  save: Save;
  /** Null when the Save has no picture to show. */
  image: string | null;
  /** The Save's video, or null when it has none to play. */
  video: string | null;
}

/** A Save, its picture at `devicePx` wide and its video, for the card view. */
export async function readCard(
  id: string,
  devicePx: number,
): Promise<ReadCard | null> {
  const rows = SavePatchesSchema.parse(
    await window.pond.query("saves.getMany", { ids: [id] }),
  );
  const save = rows.map((row) => normalise(row)).find(Boolean);
  if (!save) return null;
  return {
    save,
    image: sourceFor(save)?.(devicePx) ?? null,
    video: videoFor(save),
  };
}

/** Fits an image of this aspect inside a square of `side`, rounding to whole pixels. */
function fit(aspect: number, side: number): [number, number] {
  return aspect >= 1
    ? [side, Math.max(1, Math.round(side / aspect))]
    : [Math.max(1, Math.round(side * aspect)), side];
}

async function decode(
  url: string,
  side: number,
  aspect: number,
  signal?: AbortSignal,
) {
  const response = await fetch(url, signal ? { signal } : {});
  if (!response.ok)
    throw new Error(`Thumbnail request failed with ${response.status}`);
  const blob = await response.blob();
  /** One side is given and the other follows the image, so a wrong aspect guess never stretches it. */
  const first = await createImageBitmap(blob, {
    ...(aspect >= 1 ? { resizeWidth: side } : { resizeHeight: side }),
    resizeQuality: "medium",
  });
  if (first.width <= side && first.height <= side) return first;
  /** The aspect guess was wrong: scale the bitmap down to fit its slot, which costs no second decode. */
  const [w, h] = fit(first.width / first.height, side);
  const fitted = await createImageBitmap(first, {
    resizeWidth: w,
    resizeHeight: h,
    resizeQuality: "medium",
  });
  first.close();
  return fitted;
}

/**
 * Decodes card textures off the main thread, nearest the centre of the view first, `maxInFlight` at a time. Each frame
 * the scene calls `want` for every card short of its tier and then `pump`; wants not started that frame are dropped and
 * asked again by the next one, so the queue always follows the camera. Small decoded bitmaps and Save lookups survive
 * the scene, so closing and reopening Explore starts with what it settled on rather than an empty map.
 */
export function createThumbnailLoader({
  ids,
  aspects,
  maxInFlight = 16,
  onDecoded,
  onChange,
}: {
  ids: ReadonlyArray<string>;
  aspects: Float32Array;
  maxInFlight?: number;
  onDecoded: (card: number, tier: number, image: BitmapLease) => void;
  /** A decode finished or failed, or a batch of Saves resolved: the scene should draw again. */
  onChange: () => void;
}) {
  listenForSaveChanges();
  const count = ids.length;
  /** undefined: not asked for yet. */
  const sources: Array<Source | undefined> = Array.from({ length: count });
  const unresolved = new Set<number>();
  let resolving = false;
  const wantCard = new Int32Array(count);
  const wantTier = new Uint8Array(count);
  const wantDistance = new Float32Array(count);
  let wanted = 0;
  const inFlight = new Set<number>();
  /** Cards whose image failed: they stay swatches until the map reloads. */
  const failed = new Uint8Array(count);
  const abort = new AbortController();
  const pickStart = new Int32Array(Math.max(1, maxInFlight));
  const pickResolve = new Int32Array(RESOLVE_BATCH);
  const stats = { decodes: 0, decodeMs: 0, failures: 0 };

  /** Adds want `k` to `list`, kept sorted nearest first and at most `limit` long, and returns the list's new length. */
  function keepNearest(
    list: Int32Array,
    length: number,
    limit: number,
    k: number,
  ): number {
    const distance = wantDistance[k] ?? 0;
    const full = length >= limit;
    if (full && distance >= (wantDistance[list[limit - 1] ?? 0] ?? 0)) {
      return length;
    }
    let at = full ? limit - 1 : length;
    while (at > 0 && (wantDistance[list[at - 1] ?? 0] ?? 0) > distance) {
      list[at] = list[at - 1] ?? 0;
      at--;
    }
    list[at] = k;
    return full ? limit : length + 1;
  }

  async function resolve(cards: Array<number>): Promise<void> {
    resolving = true;
    try {
      const key = sourceSettingsKey();
      const missing: Array<number> = [];
      for (const card of cards) {
        const cached = readSourceCache(ids[card] ?? "", key);
        if (cached === undefined) missing.push(card);
        else sources[card] = cached;
      }
      if (missing.length > 0) {
        const rows = SavePatchesSchema.parse(
          await window.pond.query("saves.getMany", {
            ids: missing.flatMap((card) => ids[card] ?? []),
          }),
        );
        const byId = new Map(
          rows.flatMap((row) => {
            const save = normalise(row);
            return save ? [[save.id, save] as const] : [];
          }),
        );
        for (const card of missing) {
          const id = ids[card] ?? "";
          const save = byId.get(id);
          const source = save ? sourceFor(save) : null;
          sources[card] = source;
          writeSourceCache(id, key, source);
        }
      }
    } catch {
      for (const card of cards) {
        if (sources[card] === undefined) sources[card] = null;
      }
    } finally {
      for (const card of cards) unresolved.delete(card);
      resolving = false;
    }
    if (!abort.signal.aborted) onChange();
  }

  function start(card: number, tier: number, source: (px: number) => string) {
    const flightKey = card * 8 + tier;
    inFlight.add(flightKey);
    const side = TIERS[tier] ?? TIERS[0];
    const began = performance.now();
    void acquireBitmap(
      source(side),
      side,
      aspects[card] ?? 1,
      abort.signal,
    ).then(
      ({ lease, reused }) => {
        inFlight.delete(flightKey);
        if (abort.signal.aborted) {
          lease.release();
          return;
        }
        if (!reused) {
          stats.decodes++;
          stats.decodeMs += performance.now() - began;
        }
        onDecoded(card, tier, lease);
        onChange();
      },
      () => {
        inFlight.delete(flightKey);
        if (abort.signal.aborted) return;
        failed[card] = 1;
        stats.failures++;
        onChange();
      },
    );
  }

  /** The card's resolved media choice, reading the session cache when the batch lookup hasn't reached it yet. */
  function resolvedSource(card: number, sourceKey: string): Source | undefined {
    const source = sources[card];
    if (source !== undefined) return source;
    const cached = readSourceCache(ids[card] ?? "", sourceKey);
    if (cached === undefined) return undefined;
    sources[card] = cached;
    return cached;
  }

  return {
    stats,
    /** False once the card is known to have no image, so the scene draws it as a settled swatch. */
    drawable(card: number): boolean {
      return sources[card] !== null && failed[card] === 0;
    },
    /**
     * A lease for the card's tier bitmap when it is already decoded in the cache, or null without starting any work.
     * The scene asks on its draw pass, so a warm card is textured in the frame that first wants it.
     */
    leaseCached(card: number, tier: number): BitmapLease | null {
      if (failed[card] === 1) return null;
      /** The draw pass asks every frame, so the settings key is only built when resolution is still missing. */
      let source = sources[card];
      if (source === undefined) {
        source = resolvedSource(card, sourceSettingsKey());
      }
      if (!source) return null;
      const side = TIERS[tier] ?? TIERS[0];
      return cachedBitmap(source(side), side);
    },
    want(card: number, tier: number, distance: number): void {
      if (wanted >= count || failed[card] === 1) return;
      wantCard[wanted] = card;
      wantTier[wanted] = tier;
      wantDistance[wanted] = distance;
      wanted++;
    },
    pump(): void {
      /** One pass keeps the nearest wants in two short sorted lists, so a frame wanting 25,000 cards stays linear. */
      const free = maxInFlight - inFlight.size;
      const room = resolving ? 0 : RESOLVE_BATCH;
      const sourceKey = sourceSettingsKey();
      let starts = 0;
      let resolves = 0;
      let cacheHits = false;
      for (let k = 0; k < wanted; k++) {
        const card = wantCard[k] ?? 0;
        const source = resolvedSource(card, sourceKey);
        if (source === undefined) {
          if (room > 0 && !unresolved.has(card)) {
            resolves = keepNearest(pickResolve, resolves, room, k);
          }
        } else if (source && !inFlight.has(card * 8 + (wantTier[k] ?? 0))) {
          const tier = wantTier[k] ?? 0;
          const side = TIERS[tier] ?? TIERS[0];
          const hit = cachedBitmap(source(side), side);
          if (hit) {
            onDecoded(card, tier, hit);
            cacheHits = true;
          } else if (free > 0) {
            starts = keepNearest(pickStart, starts, free, k);
          }
        }
      }
      if (cacheHits) onChange();
      for (let i = 0; i < starts; i++) {
        const k = pickStart[i] ?? 0;
        const card = wantCard[k] ?? 0;
        const source = sources[card];
        if (source) start(card, wantTier[k] ?? 0, source);
      }
      wanted = 0;
      if (resolves === 0) return;
      /** Cards still waiting for their Save row are resolved in one batch, nearest first. */
      const toResolve: Array<number> = [];
      for (let i = 0; i < resolves; i++) {
        const card = wantCard[pickResolve[i] ?? 0] ?? 0;
        unresolved.add(card);
        toResolve.push(card);
      }
      void resolve(toResolve);
    },
    cacheStats() {
      return bitmapCache.stats();
    },
    idle(): boolean {
      return inFlight.size === 0 && !resolving;
    },
    destroy(): void {
      abort.abort();
    },
  };
}
