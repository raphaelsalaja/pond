import type { ScreenRect } from "./scene";

/**
 * Room kept clear around a focused card, and the height of its chrome: the bar of actions over the picture and the row of
 * nearby Saves under it, in CSS px.
 */
const MARGIN = 48;
export const FOCUS_CHROME = 44 + 72;
const MAX_WIDTH = 720;
const MAX_MEDIA_HEIGHT = 560;
const MIN_WIDTH = 320;
/** Shares of the view a focused card may take, so its neighbourhood stays in sight around it. */
const WIDTH_SHARE = 0.42;
/** Space between a card and the preview beside it, and the least room kept to the view's side edge. */
const GAP = 16;
const EDGE = 24;
const HEIGHT_SHARE = 0.62;

/**
 * Where a focused card grows to: as large as the view comfortably allows at its picture's aspect, level with the card
 * and beside it on the side with more room, so the card and its lit neighbourhood stay in sight. With no room on either
 * side it grows over the card instead, nudged inside the view. Either way it grows out of the card's place on the map.
 */
export function focusRect(
  card: ScreenRect,
  aspect: number,
  view: { width: number; height: number },
): ScreenRect {
  const ratio = aspect > 0 ? aspect : 1;
  const maxWidth = Math.max(
    1,
    Math.min(MAX_WIDTH, view.width * WIDTH_SHARE, view.width - MARGIN * 2),
  );
  const maxMedia = Math.max(
    1,
    Math.min(
      MAX_MEDIA_HEIGHT,
      view.height * HEIGHT_SHARE - FOCUS_CHROME,
      view.height - MARGIN * 2 - FOCUS_CHROME,
    ),
  );
  let width = Math.min(maxWidth, maxMedia * ratio);
  /** Tall pictures letterbox, so the bar always has room for its actions and the row for its neighbours. */
  width = Math.min(maxWidth, Math.max(width, Math.min(MIN_WIDTH, maxWidth)));
  const media = Math.min(maxMedia, width / ratio);
  const height = media + FOCUS_CHROME;
  const centreX = card.left + card.width / 2;
  const centreY = card.top + card.height / 2;
  const clamp = (value: number, size: number, extent: number) =>
    Math.min(Math.max(value, MARGIN), Math.max(MARGIN, extent - MARGIN - size));
  const right = view.width - (card.left + card.width);
  const left = card.left;
  const fits = (room: number) => room >= width + GAP + EDGE;
  const beside =
    right >= left
      ? fits(right)
        ? card.left + card.width + GAP
        : null
      : fits(left)
        ? card.left - GAP - width
        : null;
  return {
    left: beside ?? clamp(centreX - width / 2, width, view.width),
    top: clamp(centreY - height / 2, height, view.height),
    width,
    height,
  };
}
