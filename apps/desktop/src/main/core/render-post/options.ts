import type { RenderOptions, RenderSource } from "@pond/render";

/**
 * X, Threads, Bluesky and the React card all draw at this width, so every post
 * card comes out the same size whichever source or renderer drew it.
 */
export const POST_WIDTH = 550;
const DPR = 2;

/** What each source is drawn with; only X has a surface to pick. */
export function postRenderOptions(
  source: RenderSource,
  theme: "light" | "dark",
): RenderOptions {
  const options: RenderOptions = { theme, width: POST_WIDTH, dpr: DPR };
  if (source === "twitter") options.surface = "web-detail";
  return options;
}
