import type {
  Prefs,
  SidebarBadgeStyle,
  SidebarDestination,
  SidebarSection,
} from "@pond/schema";
import { messages } from "@shared/i18n";
import { useEffect } from "react";
import { getPrefsSnapshot, patchPrefsSection } from "@/shared/state/prefs";

const t = messages("libraryMenus");

export const SIDEBAR_SECTION_LABELS = {
  smartFolders: t("sidebarSectionSmartFoldersLabel"),
  fish: t("sidebarSectionFishLabel"),
  canvases: t("sidebarSectionCanvasesLabel"),
  folders: t("sidebarSectionFoldersLabel"),
  explore: t("sidebarSectionExploreLabel"),
} as const satisfies Record<SidebarSection, string>;

export function setSidebarSectionVisible(
  section: SidebarSection,
  visible: boolean,
): void {
  const sections = getPrefsSnapshot()?.sidebar.sections;
  if (!sections || sections[section] === visible) return;
  void patchPrefsSection("sidebar", {
    sections: { ...sections, [section]: visible },
  });
}

/** Inline rename needs its row on screen, so naming a new item brings a hidden section back. */
export function useRevealSidebarSection(
  section: SidebarSection,
  editing: boolean,
): void {
  useEffect(() => {
    if (editing) setSidebarSectionVisible(section, true);
  }, [section, editing]);
}

export const SIDEBAR_DESTINATION_GROUPS = [
  {
    id: "library",
    label: t("sidebarGroupLibraryLabel"),
    heading: false,
    destinations: [
      "all",
      "inbox",
      "uncategorized",
      "untagged",
      "recentlyAdded",
      "recentlyUsed",
      "tags",
      "random",
      "splitPosts",
      "notes",
      "trash",
    ],
  },
  {
    id: "harvesting",
    label: t("sidebarGroupHarvestingLabel"),
    heading: true,
    destinations: ["sources", "downloads"],
  },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  heading: boolean;
  destinations: ReadonlyArray<SidebarDestination>;
}>;

export const SIDEBAR_DESTINATION_LABELS = {
  all: t("sidebarDestinationAllLabel"),
  inbox: t("sidebarDestinationInboxLabel"),
  uncategorized: t("sidebarDestinationUncategorizedLabel"),
  untagged: t("sidebarDestinationUntaggedLabel"),
  recentlyAdded: t("sidebarDestinationRecentlyAddedLabel"),
  recentlyUsed: t("sidebarDestinationRecentlyUsedLabel"),
  tags: t("sidebarDestinationTagsLabel"),
  random: t("sidebarDestinationRandomLabel"),
  splitPosts: t("sidebarDestinationSplitPostsLabel"),
  notes: t("sidebarDestinationNotesLabel"),
  trash: t("sidebarDestinationTrashLabel"),
  downloads: t("sidebarDestinationDownloadsLabel"),
  sources: t("sidebarDestinationSourcesLabel"),
} as const satisfies Record<SidebarDestination, string>;

export function moveVisibleSidebarDestination(
  order: ReadonlyArray<SidebarDestination>,
  group: ReadonlyArray<SidebarDestination>,
  visible: ReadonlyArray<SidebarDestination>,
  destination: SidebarDestination,
  over: SidebarDestination,
): Array<SidebarDestination> {
  const visibleOrder = order.filter(
    (item) => group.includes(item) && visible.includes(item),
  );
  const sourceIndex = visibleOrder.indexOf(destination);
  const targetIndex = visibleOrder.indexOf(over);
  if (sourceIndex < 0 || targetIndex < 0) return [...order];
  visibleOrder.splice(sourceIndex, 1);
  visibleOrder.splice(targetIndex, 0, destination);

  let visibleIndex = 0;
  return order.map((item) =>
    group.includes(item) && visible.includes(item)
      ? (visibleOrder[visibleIndex++] ?? item)
      : item,
  );
}

export function resolveSidebarBadgeStyle(
  sidebar: Prefs["sidebar"],
  destination?: SidebarDestination,
): SidebarBadgeStyle {
  if (destination) {
    const override = sidebar.badgeOverrides[destination];
    if (override) return override;
  }
  return sidebar.badgeStyle;
}
