import { z } from "zod";
import { ShellHintSchema } from "./shell-hint";

/** The zoomed-out view between two Libraries. It spans a window reload, so main, preload and index.html share it. */

/** How small a Library's card is. index.html repeats it for the first paint. */
export const ZOOM_SCALE = 0.64;
/** Space between two cards before scaling, in CSS pixels. */
export const ZOOM_GAP = 48;
/** The height the camera pulls back from, as a share of the window. Leaves room for a caption below the card. */
const ZOOM_ORIGIN_Y = 0.32;
/** One move of the camera, in either direction. */
export const ZOOM_MS = 700;

/** What the reloaded window needs to draw the same view before its first paint. */
export const LibraryArrivalSchema = z.object({
  name: z.string(),
  icon: z.string().nullable(),
  /** The part of the Library you left that is still in view, as an image. */
  peek: z.string().nullable(),
  /** The next Library's theme. The window's own hint still holds the theme it was created with. */
  shell: ShellHintSchema,
  /** The same theme as CSS variables, for the first paint. */
  tokens: z.record(z.string(), z.string()),
});

export type LibraryArrival = z.infer<typeof LibraryArrivalSchema>;

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the Library you left still shows once the camera rests on the next one, in window coordinates. */
export function peekRect(
  { width, height }: Pick<Area, "width" | "height">,
  zoomFactor = 1,
): Area {
  return {
    x: 0,
    y: Math.round(height * ZOOM_ORIGIN_Y * (1 - ZOOM_SCALE)),
    width: Math.max(
      0,
      Math.round(
        (width * (1 - ZOOM_SCALE)) / 2 - ZOOM_GAP * zoomFactor * ZOOM_SCALE,
      ),
    ),
    height: Math.round(height * ZOOM_SCALE),
  };
}
