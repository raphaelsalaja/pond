import {
  IconCalendarDate,
  IconCalendarPlus,
  IconDice,
  IconGripDotsVertical,
  IconMediaLibrary,
  IconSortAlphaAscending,
} from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { createElement } from "react";
import { sortFolder } from "@/features/library/state/folder-sort";

const SORTS = [
  { key: "manual", label: "Custom Order", Icon: IconGripDotsVertical },
  { key: "savedAt", label: "Date Saved", Icon: IconCalendarDate },
  { key: "createdAt", label: "Date Added", Icon: IconCalendarPlus },
  { key: "title", label: "Title", Icon: IconSortAlphaAscending },
  { key: "type", label: "Type", Icon: IconMediaLibrary },
  { key: "random", label: "Random", Icon: IconDice },
] as const;

/** Sidebar menus draw a glyph per row; compact menus list labels only. */
export function folderSortMenuItems({
  folderId,
  sortKey = "savedAt",
  glyphs,
}: {
  folderId: string;
  sortKey: string | undefined;
  glyphs: boolean;
}): Array<MenuItemSpec> {
  return SORTS.map(({ key, label, Icon }) => ({
    type: "checkbox",
    label,
    icon: glyphs ? createElement(Icon) : undefined,
    checked: sortKey === key,
    onCheckedChange: () => void sortFolder(folderId, key),
  }));
}
