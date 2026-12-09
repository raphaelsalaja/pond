import type { ScreenRect } from "./scene";

/** Room kept clear around a focused card, and the height of its bar of actions, in CSS px. */
const MARGIN = 48;
export const FOCUS_BAR = 44;
const MAX_WIDTH = 960;
const MAX_MEDIA_HEIGHT = 720;
const MIN_WIDTH = 320;

/**
 * Where a focused card grows to: as large as the view comfortably allows at its picture's aspect, centred where the card
 * is, then nudged inside the view. It enlarges in place, so the map around it keeps its bearings.
 */
export function focusRect(
  card: ScreenRect,
  aspect: number,
  view: { width: number; height: number },
): ScreenRect {
  const ratio = aspect > 0 ? aspect : 1;
  const maxWidth = Math.max(1, Math.min(MAX_WIDTH, view.width - MARGIN * 2));
  const maxMedia = Math.max(
    1,
    Math.min(MAX_MEDIA_HEIGHT, view.height - MARGIN * 2 - FOCUS_BAR),
  );
  let width = Math.min(maxWidth, maxMedia * ratio);
  /** Tall pictures letterbox, so the bar always has room for its actions. */
  width = Math.min(maxWidth, Math.max(width, Math.min(MIN_WIDTH, maxWidth)));
  const media = Math.min(maxMedia, width / ratio);
  const height = media + FOCUS_BAR;
  const centreX = card.left + card.width / 2;
  const centreY = card.top + card.height / 2;
  const clamp = (value: number, size: number, extent: number) =>
    Math.min(Math.max(value, MARGIN), Math.max(MARGIN, extent - MARGIN - size));
  return {
    left: clamp(centreX - width / 2, width, view.width),
    top: clamp(centreY - height / 2, height, view.height),
    width,
    height,
  };
}
