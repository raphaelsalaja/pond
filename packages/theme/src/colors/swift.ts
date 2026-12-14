import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_THEMES } from "./ramps.ts";
import { buildThemeTokens } from "./tokens.ts";

const here = import.meta.dirname;

/** Display P3 components and alpha, each 0 to 1. */
type P3 = [number, number, number, number];

const SRGB_TO_LINEAR = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const LINEAR_TO_GAMMA = (c: number) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;

type Triple = [number, number, number];

/** Back to the sRGB curve, clipped to the P3 gamut. */
const encode = (c: number) => LINEAR_TO_GAMMA(Math.min(1, Math.max(0, c)));

/** sRGB to Display P3: both share the sRGB transfer curve, so only the primaries change. */
function srgbToP3(r: number, g: number, b: number): Triple {
  const lr = SRGB_TO_LINEAR(r);
  const lg = SRGB_TO_LINEAR(g);
  const lb = SRGB_TO_LINEAR(b);
  return [
    encode(0.8224621 * lr + 0.177538 * lg),
    encode(0.0331941 * lr + 0.9668058 * lg),
    encode(0.0170827 * lr + 0.0723974 * lg + 0.9105199 * lb),
  ];
}

const alpha = (value: string | undefined) =>
  value === undefined ? 1 : Number(value);

function parse(value: string): P3 {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = Number.parseInt(hex[1] ?? "", 16);
    return [
      ...srgbToP3(
        ((n >> 16) & 255) / 255,
        ((n >> 8) & 255) / 255,
        (n & 255) / 255,
      ),
      1,
    ];
  }
  const rgb = /^rgb\(([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/.exec(
    value,
  );
  if (rgb) {
    return [
      ...srgbToP3(
        Number(rgb[1]) / 255,
        Number(rgb[2]) / 255,
        Number(rgb[3]) / 255,
      ),
      alpha(rgb[4]),
    ];
  }
  const p3 =
    /^color\(display-p3 ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/.exec(
      value,
    );
  if (p3) {
    return [Number(p3[1]), Number(p3[2]), Number(p3[3]), alpha(p3[4])];
  }
  throw new Error(`Can't write ${value} as a Swift color`);
}

const camel = (token: string, prefix: string) =>
  token
    .slice(prefix.length)
    .replace(/^-+/, "")
    .replaceAll(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())
    .replace(/^2x/, "xx");

const number = (n: number) => String(Number(n.toFixed(4)));

const p3 = ([r, g, b, a]: P3) =>
  `UIColor(displayP3Red: ${number(r)}, green: ${number(g)}, blue: ${number(b)}, alpha: ${number(a)})`;

/** Reads `--ds-<group>-<name>: <n>px;` or a bare number from one of the package's CSS files. */
function scale(file: string, group: string): Array<[string, number]> {
  const css = readFileSync(join(here, "..", file), "utf8");
  const out: Array<[string, number]> = [];
  for (const match of css.matchAll(
    new RegExp(`--ds-${group}-([a-z0-9-]+):\\s*([\\d.]+)(px)?;`, "g"),
  )) {
    out.push([camel(`-${match[1]}`, ""), Number(match[2])]);
  }
  return out;
}

/** The theme as Swift for the iPhone app: P3 colors that follow light and dark, then the radius, space and weight scales. */
export function buildSwiftTheme(): string {
  const light = buildThemeTokens(DEFAULT_THEMES.light, "p3").tokens;
  const dark = buildThemeTokens(DEFAULT_THEMES.dark, "p3").tokens;
  const night = new Map(Object.entries(dark));
  const colors = Object.entries(light).map(([token, value]) => {
    const name = camel(token, "--ds");
    const darkValue = night.get(token) ?? value;
    const pair = `dynamic(\n      light: ${p3(parse(value))},\n      dark: ${p3(parse(darkValue))})`;
    return { name, pair };
  });
  const lines = [
    "// Generated from packages/theme by `pnpm --filter @pond/theme generate`. Don't edit by hand.",
    "",
    "import SwiftUI",
    "import UIKit",
    "",
    "/// Pond's design tokens, the same values the desktop app uses as `--ds-*` CSS properties.",
    "enum DS {",
    "  /// Colors for UIKit. Each follows the trait collection's light or dark style.",
    "  enum UI {",
    ...colors.map(({ name, pair }) => `    static let ${name} = ${pair}`),
    "",
    "    private static func dynamic(light: UIColor, dark: UIColor) -> UIColor {",
    "      UIColor { $0.userInterfaceStyle == .dark ? dark : light }",
    "    }",
    "  }",
    "",
    ...colors.map(
      ({ name }) => `  static let ${name} = Color(uiColor: UI.${name})`,
    ),
    "",
    "  enum Radius {",
    ...scale("radius/radius.css", "radius")
      .filter(([name]) => name !== "full")
      .map(([name, value]) => `    static let ${name}: CGFloat = ${value}`),
    "  }",
    "",
    "  enum Space {",
    ...scale("space/space.css", "space").map(
      ([name, value]) => `    static let ${name}: CGFloat = ${value}`,
    ),
    "  }",
    "",
    "  /// CSS weights, 100 to 900, for the variable UI font's weight axis.",
    "  enum Weight {",
    ...scale("typography/typography.css", "weight").map(
      ([name, value]) => `    static let ${name}: CGFloat = ${value}`,
    ),
    "  }",
    "}",
    "",
  ];
  return lines.join("\n");
}
