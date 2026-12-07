import type { FunctionComponent, SVGProps } from "react";

/** The stroke is part of the drawing and `size` sets both lengths, so callers override neither. */
export interface IconProps extends Omit<
  SVGProps<SVGSVGElement>,
  "strokeWidth" | "width" | "height"
> {
  /** Rendered width and height. Numbers are pixels. */
  size?: number | string;
  title?: string;
}

export type IconStyle = "outline" | "fill";

export type IconNode = ReadonlyArray<
  readonly [string, Readonly<Record<string, string>>]
>;

export type IconComponent = FunctionComponent<IconProps> & {
  /** The drawing behind a generated glyph, so its shapes can morph into another glyph's. */
  glyph?: { style: IconStyle; nodes: IconNode };
};
