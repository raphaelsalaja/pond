import { IconEye, IconEyeSlash, IconSidebarEdit } from "@pond/icons";
import type { Prefs } from "@pond/schema";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";

const t = messages("libraryMenus");

type SidebarPrefs = Prefs["sidebar"];

/** Library is where every other item falls back to, so it has no setting. */
export const HIDEABLE_RAIL_ITEMS = [
  "fish",
  "canvases",
  "explore",
  "inbox",
  "tags",
  "sources",
  "downloads",
] as const;

export type HideableRailItem = (typeof HIDEABLE_RAIL_ITEMS)[number];

function isHideableRailItem(item: string): item is HideableRailItem {
  return HIDEABLE_RAIL_ITEMS.some((hideable) => hideable === item);
}

/** Sections and pages keep their settings apart; the rail reads both, so hiding here hides the sidebar's copy too. */
function railItemVisible(
  sidebar: SidebarPrefs,
  item: HideableRailItem,
): boolean {
  switch (item) {
    case "fish":
    case "canvases":
    case "explore":
      return sidebar.sections[item];
    default:
      return sidebar.destinations[item];
  }
}

function withVisibility(
  sidebar: SidebarPrefs,
  items: ReadonlyArray<HideableRailItem>,
  visible: boolean,
): Partial<SidebarPrefs> {
  const sections = { ...sidebar.sections };
  const destinations = { ...sidebar.destinations };
  let changedSections = false;
  let changedDestinations = false;
  for (const item of items) {
    switch (item) {
      case "fish":
      case "canvases":
      case "explore":
        sections[item] = visible;
        changedSections = true;
        break;
      default:
        destinations[item] = visible;
        changedDestinations = true;
    }
  }
  const next: Partial<SidebarPrefs> = {};
  if (changedSections) next.sections = sections;
  if (changedDestinations) next.destinations = destinations;
  return next;
}

/** `item` is the rail item under the pointer; without one the menu is for the rail's empty space. */
export function railMenuItems({
  item,
  labels,
  sidebar,
  patch,
  customize,
}: {
  item: string | undefined;
  labels: Record<HideableRailItem, string>;
  sidebar: SidebarPrefs;
  patch: (next: Partial<SidebarPrefs>) => void;
  customize: () => void;
}): Array<MenuItemSpec> {
  const hidden = HIDEABLE_RAIL_ITEMS.filter(
    (hideable) => !railItemVisible(sidebar, hideable),
  );
  const show = (items: ReadonlyArray<HideableRailItem>) =>
    patch(withVisibility(sidebar, items, true));

  return [
    ...(item && isHideableRailItem(item)
      ? [
          {
            label: t("sidebarHideSectionLabel", { section: labels[item] }),
            icon: <IconEyeSlash />,
            onClick: () => patch(withVisibility(sidebar, [item], false)),
          },
          { type: "separator" as const },
        ]
      : []),
    {
      type: "submenu",
      label: t("sidebarShowHiddenLabel"),
      icon: <IconEye />,
      disabled: hidden.length === 0,
      items: [
        ...hidden.map((hideable): MenuItemSpec => ({
          label: labels[hideable],
          onClick: () => show([hideable]),
        })),
        ...(hidden.length > 1
          ? [
              { type: "separator" as const },
              { label: t("sidebarShowAllLabel"), onClick: () => show(hidden) },
            ]
          : []),
      ],
    },
    {
      label: t("customizeSidebarLabel"),
      icon: <IconSidebarEdit />,
      onClick: customize,
    },
  ];
}
