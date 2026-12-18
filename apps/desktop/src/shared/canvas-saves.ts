/** A Save card at its default size: room for an image above the title and domain. */
const SAVE_SIZE = { width: 240, height: 216 } as const;

/** The title and domain under a Save's image, in Canvas units. */
const SAVE_CAPTION_HEIGHT = 58;

/** Space between the cards of a batch. */
export const SAVE_GAP = 40;

/** The Library's tiles stop at these shapes, so a panorama never lands as a sliver. */
const MIN_ASPECT = 0.4;
const MAX_ASPECT = 2.5;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 20_000;

interface Size {
  width: number;
  height: number;
}

/** How new Saves land, from Settings › Canvas and what is known of each image. */
export interface SaveLook {
  hideDetails: boolean;
  lockAspect: boolean;
  /** Width over height of each Save's image, where it is known and wanted. */
  aspects: ReadonlyMap<string, number>;
}

export const PLAIN_LOOK: SaveLook = {
  hideDetails: false,
  lockAspect: false,
  aspects: new Map(),
};

export function clampAspect(aspect: number): number {
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, aspect));
}

/** A card's height for an image of this shape at this width, with or without its caption. */
export function saveHeightFor(
  width: number,
  aspect: number,
  caption: number,
): number {
  const height = Math.round(width / clampAspect(aspect)) + caption;
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height));
}

/** The size a Save lands at: its image's shape at the default width, or the default card. */
export function saveSizeFor(saveId: string, look: SaveLook): Size {
  const caption = look.hideDetails ? 0 : SAVE_CAPTION_HEIGHT;
  const aspect = look.aspects.get(saveId);
  return {
    width: SAVE_SIZE.width,
    height: aspect
      ? saveHeightFor(SAVE_SIZE.width, aspect, caption)
      : SAVE_SIZE.height - SAVE_CAPTION_HEIGHT + caption,
  };
}

interface SaveFlags {
  hideDetails?: true;
  lockAspect?: true;
}

/** The flags a placed Save takes from the look. Each is omitted while off, as the Canvas file stores them. */
export function saveFlagsFor(look: SaveLook): SaveFlags {
  const flags: SaveFlags = {};
  if (look.hideDetails) flags.hideDetails = true;
  if (look.lockAspect) flags.lockAspect = true;
  return flags;
}

interface SaveStack {
  offsets: Array<{ x: number; y: number }>;
  width: number;
  height: number;
}

/**
 * Cards of one width in columns, each under the shortest column so far.
 * Cards of one height fill the rows in order, as a plain grid would.
 */
export function stackSaves(
  sizes: ReadonlyArray<Size>,
  columns: number,
  gap = SAVE_GAP,
): SaveStack {
  const bottoms = Array.from({ length: columns }, () => 0);
  const offsets = sizes.map((size) => {
    let column = 0;
    for (let index = 1; index < columns; index += 1) {
      if ((bottoms[index] ?? 0) < (bottoms[column] ?? 0)) column = index;
    }
    const y = bottoms[column] ?? 0;
    bottoms[column] = y + size.height + gap;
    return { x: column * (SAVE_SIZE.width + gap), y };
  });
  const across = Math.min(columns, sizes.length);
  return {
    offsets,
    width: across * SAVE_SIZE.width + Math.max(0, across - 1) * gap,
    height: Math.max(0, Math.max(...bottoms) - gap),
  };
}
