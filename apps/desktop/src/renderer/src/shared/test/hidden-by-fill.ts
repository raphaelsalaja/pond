import { THEME_PRESETS } from "@pond/schema/db";
import type { Gamut } from "@pond/theme/tokens";
import { paintTheme } from "@/shared/lib/paint-theme";

const GAMUTS: Array<Gamut> = ["srgb", "p3"];

/** Fainter than this, a fill is hard to see. Stronger, it hides what it covers. */
const FAINTEST = 0.05;
const STRONGEST = 0.25;

/** How opaque a computed color paints, from 0 to 1. */
function opacityOf(color: string): number {
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  if (!context) throw new Error("No 2d context");
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return (context.getImageData(0, 0, 1, 1).data[3] ?? 0) / 255;
}

/**
 * Paints every built-in theme and lists each fill that hides what it covers,
 * or can't be seen. `fills` reads each fill's computed color by name.
 */
export function hiddenByFill(
  fills: Readonly<Record<string, () => string>>,
): Array<string> {
  const failures: Array<string> = [];
  for (const { id, def } of THEME_PRESETS) {
    for (const gamut of GAMUTS) {
      paintTheme(def, gamut);
      for (const [name, read] of Object.entries(fills)) {
        const opacity = opacityOf(read());
        if (opacity < FAINTEST || opacity > STRONGEST) {
          failures.push(`${name} in ${id} (${gamut}): ${opacity.toFixed(2)}`);
        }
      }
    }
  }
  return failures;
}
