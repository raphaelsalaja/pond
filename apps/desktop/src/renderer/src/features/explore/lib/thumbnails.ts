import {
  buildOriginalMediaUnits,
  cardThumbnailUrl,
  pickCardUnit,
  previewThumbUrlFor,
  shouldBlurSensitiveThumbnail,
  thumbUrlFor,
} from "@/features/saves/media";
import { normalise, SavePatchesSchema } from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import { getPrefsSnapshot } from "@/shared/state/prefs";
import { TIERS } from "./lod";

/** Explore reads Saves straight from main rather than through the pool, so a 100,000-card map never fills it. */
const RESOLVE_BATCH = 250;

/** How to ask for a card's image at a given width in device px, or null when the card stays a swatch. */
type Source = ((devicePx: number) => string) | null;

function blurred(save: Save): boolean {
  const ai = getPrefsSnapshot()?.ai;
  return shouldBlurSensitiveThumbnail(
    Boolean(ai?.enableSensitiveContent && ai.blurSensitiveThumbnails),
    save.sensitiveScore,
  );
}

function sourceFor(save: Save): Source {
  if (blurred(save) || cardThumbnailUrl(save) === null) return null;
  const unit = pickCardUnit(save);
  if (!unit) return null;
  if (unit.isVideo) {
    const poster = unit.posterUrl;
    return poster ? (px) => thumbUrlFor(poster, px, 1) : null;
  }
  if (unit.requiresGeneratedPreview) {
    return (px) =>
      previewThumbUrlFor(unit.url, px / (globalThis.devicePixelRatio || 1));
  }
  return (px) => thumbUrlFor(unit.url, px, 1);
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
  signal: AbortSignal,
) {
  const response = await fetch(url, { signal });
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
 * asked again by the next one, so the queue always follows the camera.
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
  onDecoded: (card: number, tier: number, image: ImageBitmap) => void;
  /** A decode finished or failed, or a batch of Saves resolved: the scene should draw again. */
  onChange: () => void;
}) {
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
      const rows = SavePatchesSchema.parse(
        await window.pond.query("saves.getMany", {
          ids: cards.flatMap((card) => ids[card] ?? []),
        }),
      );
      const byId = new Map(
        rows.flatMap((row) => {
          const save = normalise(row);
          return save ? [[save.id, save] as const] : [];
        }),
      );
      for (const card of cards) {
        const save = byId.get(ids[card] ?? "");
        sources[card] = save ? sourceFor(save) : null;
      }
    } catch {
      for (const card of cards) sources[card] = null;
    } finally {
      for (const card of cards) unresolved.delete(card);
      resolving = false;
    }
    if (!abort.signal.aborted) onChange();
  }

  function start(card: number, tier: number, source: (px: number) => string) {
    const key = card * 8 + tier;
    inFlight.add(key);
    const side = TIERS[tier] ?? TIERS[0];
    const began = performance.now();
    decode(source(side), side, aspects[card] ?? 1, abort.signal).then(
      (image) => {
        inFlight.delete(key);
        if (abort.signal.aborted) {
          image.close();
          return;
        }
        stats.decodes++;
        stats.decodeMs += performance.now() - began;
        onDecoded(card, tier, image);
        onChange();
      },
      () => {
        inFlight.delete(key);
        if (abort.signal.aborted) return;
        failed[card] = 1;
        stats.failures++;
        onChange();
      },
    );
  }

  return {
    stats,
    /** False once the card is known to have no image, so the scene draws it as a settled swatch. */
    drawable(card: number): boolean {
      return sources[card] !== null && failed[card] === 0;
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
      let starts = 0;
      let resolves = 0;
      for (let k = 0; k < wanted; k++) {
        const card = wantCard[k] ?? 0;
        const source = sources[card];
        if (source === undefined) {
          if (room > 0 && !unresolved.has(card)) {
            resolves = keepNearest(pickResolve, resolves, room, k);
          }
        } else if (
          source &&
          free > 0 &&
          !inFlight.has(card * 8 + (wantTier[k] ?? 0))
        ) {
          starts = keepNearest(pickStart, starts, free, k);
        }
      }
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
    idle(): boolean {
      return inFlight.size === 0 && !resolving;
    },
    destroy(): void {
      abort.abort();
    },
  };
}
