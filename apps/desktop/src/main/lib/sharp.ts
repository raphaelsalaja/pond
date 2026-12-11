import type Sharp from "sharp";

let loading: Promise<typeof Sharp> | null = null;

/**
 * Loads libvips on first use rather than at launch. Its defaults keep 50 MB of
 * decoded operations and 20 open files for the life of a long-running process.
 */
export function loadSharp(): Promise<typeof Sharp> {
  loading ??= import("sharp").then(({ default: sharp }) => {
    sharp.cache({ memory: 16, files: 0, items: 50 });
    return sharp;
  });
  return loading;
}
