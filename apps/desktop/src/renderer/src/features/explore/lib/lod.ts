/**
 * Level of detail. A card is drawn from the smallest texture tier that covers its longest side in device pixels; below
 * `SWATCH_BELOW_CSS_PX` it is its average colour and nothing is decoded. Thresholds come from the renderer spike in
 * #1066. The 16 px tier is for the widest zooms that still show pictures: there a big screen holds 80,000 cards, and at
 * 32 px they would need 313 MB, past the atlas budget.
 */
export const TIERS = [16, 32, 64, 128, 256, 512] as const;

const SWATCH_BELOW_CSS_PX = 6;

/** Cards smaller than this on screen drop their rounded corners, which can't be seen at that size anyway. */
const CORNERS_FROM_CSS_PX = 24;

/** The tier for a card this long in device pixels, or -1 for a colour swatch. */
export function tierFor(longestCssPx: number, dpr: number): number {
  if (longestCssPx < SWATCH_BELOW_CSS_PX) return -1;
  const devicePx = longestCssPx * dpr;
  const tier = TIERS.findIndex((side) => side >= devicePx * 0.9);
  return tier < 0 ? TIERS.length - 1 : tier;
}

/** Corner radius in CSS px: the Library's own card radius, shrunk on small cards and gone below 24 px. */
export function cornerRadius(longestCssPx: number, radius: number): number {
  if (longestCssPx < CORNERS_FROM_CSS_PX) return 0;
  return Math.min(radius, longestCssPx * 0.05);
}
