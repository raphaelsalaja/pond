import { z } from "zod";
import type { PredicateValue } from "./types";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  return toRgb(Number.parseInt(m[1], 16));
}

function toRgb(rgb: number): Rgb {
  return { r: (rgb >> 16) & 255, g: (rgb >> 8) & 255, b: rgb & 255 };
}

export const DEFAULT_COLOR_TOLERANCE = 60;

const ColorMatch = z.union([
  z.string().transform((hex) => ({ hex, tolerance: DEFAULT_COLOR_TOLERANCE })),
  z.object({
    hex: z.string(),
    tolerance: z
      .number()
      .finite()
      .min(0)
      .max(150)
      .default(DEFAULT_COLOR_TOLERANCE),
  }),
]);

export function readColorMatch(
  value: PredicateValue | { hex: string; tolerance?: number } | undefined,
): { hex: string; tolerance: number } | null {
  const parsed = ColorMatch.safeParse(value);
  if (!parsed.success || !parseHex(parsed.data.hex)) return null;
  return {
    hex: `#${parsed.data.hex.trim().replace(/^#/, "").toLowerCase()}`,
    tolerance: parsed.data.tolerance,
  };
}

function isNear(a: Rgb, b: Rgb, tolerance: number): boolean {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db <= tolerance * tolerance;
}

export function colorNear(
  targetHex: string,
  palette: ReadonlyArray<string>,
  tolerance = DEFAULT_COLOR_TOLERANCE,
): boolean {
  const target = parseHex(targetHex);
  if (!target) return false;
  for (const hex of palette) {
    const c = parseHex(hex);
    if (c && isNear(c, target, tolerance)) return true;
  }
  return false;
}

const HASH = 35;
const COMMA = 44;
const QUOTE = 34;
const CLOSE = 93;

/** Reads six hex digits, or -1 when one of them isn't. */
function rgbAt(text: string, start: number): number {
  let rgb = 0;
  for (let index = start; index < start + 6; index += 1) {
    const code = text.charCodeAt(index);
    const letter = code | 32;
    if (code >= 48 && code <= 57) rgb = rgb * 16 + code - 48;
    else if (letter >= 97 && letter <= 102) rgb = rgb * 16 + letter - 87;
    else return -1;
  }
  return rgb;
}

/**
 * `colorNear` for a palette still in its JSON column, read without decoding it.
 * Answers `null` when the JSON is anything but a list of six-digit colors, so the caller decodes it.
 */
export function encodedColorNear(
  targetHex: string,
  palette: string,
  tolerance: number,
): boolean | null {
  const target = parseHex(targetHex);
  if (!target) return false;
  if (!palette.startsWith('["')) return null;
  let near = false;
  let index = 2;
  while (true) {
    if (palette.charCodeAt(index) === HASH) index += 1;
    const rgb = rgbAt(palette, index);
    if (rgb < 0 || palette.charCodeAt(index + 6) !== QUOTE) return null;
    near ||= isNear(toRgb(rgb), target, tolerance);
    const next = palette.charCodeAt(index + 7);
    if (next === CLOSE && palette.length === index + 8) return near;
    if (next !== COMMA || palette.charCodeAt(index + 8) !== QUOTE) return null;
    index += 9;
  }
}

export const COLOR_PRESETS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: "Black", hex: "#111111" },
  { label: "White", hex: "#ffffff" },
  { label: "Gray", hex: "#9e9e9e" },
  { label: "Brown", hex: "#a48057" },
  { label: "Pink", hex: "#fc85b3" },
  { label: "Red", hex: "#ff2727" },
  { label: "Orange", hex: "#ffa34b" },
  { label: "Yellow", hex: "#ffd534" },
  { label: "Green", hex: "#47c595" },
  { label: "Teal", hex: "#51c4c4" },
  { label: "Blue", hex: "#2b76e7" },
  { label: "Purple", hex: "#6d50ed" },
];
