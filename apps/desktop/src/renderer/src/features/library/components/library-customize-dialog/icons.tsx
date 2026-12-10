import {
  IconAlbum2,
  IconBagShopping,
  IconBook,
  IconBookmark,
  IconCamera,
  IconCode2,
  IconCube,
  IconDownload,
  IconFlag,
  IconGamepad,
  IconGlobe,
  IconHashtag,
  IconHeart,
  IconHouse,
  IconImage,
  IconInbox,
  IconLayers,
  IconLeaf,
  IconLightbulb,
  IconLocation,
  IconMagnifier,
  IconMusicNote,
  IconNote,
  IconPaintbrush,
  IconPalette,
  IconPlane,
  IconRocket,
  IconSparkle,
  IconStar,
  IconTrophy,
  IconTypography,
  IconVideo,
} from "@pond/icons";
import type { IconComponent, IconProps } from "@pond/icons/types";
import { contrastOnHex } from "@pond/theme/tokens";
import { LOGO_PATH, LOGO_VIEW_BOX } from "@pond/ui";
import { FOLDER_ICONS } from "@/shared/lib/folder-icons";
import type { FolderIconId } from "@/shared/lib/folder-icons";

/** Padded so the mark sits at the optical size of the 18px fill icons. */
const POND_INSET = 24;

function PondIcon({ size = 18 }: IconProps) {
  const box = LOGO_VIEW_BOX + POND_INSET * 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-POND_INSET} ${-POND_INSET} ${box} ${box}`}
      xmlns="http://www.w3.org/2000/svg"
      fill="currentColor"
      aria-hidden
    >
      <path fillRule="evenodd" clipRule="evenodd" d={LOGO_PATH} />
    </svg>
  );
}

const FILLS = {
  bookmark: IconBookmark,
  album: IconAlbum2,
  tag: IconHashtag,
  download: IconDownload,
  code: IconCode2,
  star: IconStar,
  heart: IconHeart,
  sparkle: IconSparkle,
  image: IconImage,
  camera: IconCamera,
  video: IconVideo,
  music: IconMusicNote,
  book: IconBook,
  note: IconNote,
  palette: IconPalette,
  brush: IconPaintbrush,
  typography: IconTypography,
  layers: IconLayers,
  cube: IconCube,
  globe: IconGlobe,
  pin: IconLocation,
  plane: IconPlane,
  house: IconHouse,
  inbox: IconInbox,
  lightbulb: IconLightbulb,
  flag: IconFlag,
  trophy: IconTrophy,
  rocket: IconRocket,
  gamepad: IconGamepad,
  leaf: IconLeaf,
  shopping: IconBagShopping,
  research: IconMagnifier,
} satisfies Partial<Record<Exclude<FolderIconId, "folder">, IconComponent>>;

type FilledIconId = keyof typeof FILLS;

export type LibraryIconId = "pond" | FilledIconId;

/** Logos are drawn solid, so only folder icons with a fill drawing are offered. */
function isFilled(id: FolderIconId): id is FilledIconId {
  return id in FILLS;
}

export const LIBRARY_ICONS: ReadonlyArray<{
  id: LibraryIconId;
  label: string;
  Icon: IconComponent;
}> = [
  { id: "pond", label: "Pond", Icon: PondIcon },
  ...FOLDER_ICONS.flatMap(({ id, label }) =>
    isFilled(id) ? [{ id, label, Icon: FILLS[id] }] : [],
  ),
];

export function LibraryIcon({
  name,
  size,
}: {
  name: LibraryIconId;
  size?: number;
}) {
  const Icon = LIBRARY_ICONS.find((item) => item.id === name)?.Icon ?? PondIcon;
  return <Icon size={size} />;
}

const HUES = [
  ["red", "Red"],
  ["orange", "Orange"],
  ["gold", "Gold"],
  ["yellow", "Yellow"],
  ["lime", "Lime"],
  ["green", "Green"],
  ["jade", "Jade"],
  ["teal", "Teal"],
  ["cyan", "Cyan"],
  ["blue", "Blue"],
  ["indigo", "Indigo"],
  ["violet", "Violet"],
  ["purple", "Purple"],
  ["magenta", "Magenta"],
  ["pink", "Pink"],
] as const;

export interface LibrarySwatch {
  /** A hue id such as `gold-bright`, or a custom `#rrggbb`. */
  id: string;
  label: string;
  fill: string;
  contrast: string;
  /** The theme's dark contrast ink for this fill, even where the automatic contrast is white. */
  ink: string;
}

function swatch(id: string, label: string, fill: string, contrast: string) {
  return {
    id,
    label,
    fill,
    contrast,
    ink: `oklch(from ${fill} 0.25 max(calc(c * 0.08), 0.04) h)`,
  };
}

/** Step 9 is identical in light and dark themes, so saved logos look the same in both. */
const LIBRARY_SWATCHES: ReadonlyArray<LibrarySwatch> = [
  ...HUES.map(([hue, label]) =>
    swatch(hue, label, `var(--ds-${hue})`, `var(--ds-${hue}-contrast)`),
  ),
  ...HUES.map(([hue, label]) =>
    swatch(
      `${hue}-bright`,
      `Bright ${label}`,
      `oklch(from var(--ds-${hue}) calc(l + 0.12) calc(c * 1.1) h)`,
      `var(--ds-${hue}-contrast)`,
    ),
  ),
];

/** The short row the dialog offers; older Libraries may still use any swatch above. */
const PRESET_HUES = new Set([
  "red",
  "orange",
  "gold",
  "green",
  "blue",
  "purple",
  "pink",
]);

export const LIBRARY_SWATCH_PRESETS = LIBRARY_SWATCHES.filter((entry) =>
  PRESET_HUES.has(entry.id),
);

export function isHexColor(value: string | undefined): value is string {
  return value !== undefined && /^#[0-9a-f]{6}$/i.test(value);
}

/** A swatch id, or a custom hex whose automatic contrast follows the theme's 4.5:1 rule. */
export function librarySwatch(id: string | undefined): LibrarySwatch | null {
  const known = LIBRARY_SWATCHES.find((entry) => entry.id === id);
  if (known) return known;
  if (!isHexColor(id)) return null;
  const hex = id.toLowerCase();
  return swatch(hex, "Custom", hex, contrastOnHex(hex) ?? "white");
}

export const DEFAULT_LIBRARY_SWATCH: LibrarySwatch = swatch(
  "blue",
  "Blue",
  "var(--ds-blue)",
  "var(--ds-blue-contrast)",
);

/** Auto keeps the tile's contrast color: white, or dark ink where white doesn't read. */
export const AUTO_GLYPH_COLOR = "auto";

export const LIBRARY_GLYPH_PRESETS = [
  { id: AUTO_GLYPH_COLOR, label: "Auto" },
  { id: "white", label: "White" },
  { id: "black", label: "Black" },
] as const;

/** The color a glyph is drawn in on a tile: a preset id or a custom hex. */
export function glyphCss(glyph: string, tile: LibrarySwatch): string {
  if (glyph === "white") return "white";
  if (glyph === "black") return tile.ink;
  if (isHexColor(glyph)) return glyph;
  return tile.contrast;
}
