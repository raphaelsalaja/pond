import { IconCalendar, IconCalendarCheck, IconCalendarDate } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { recentlyAddedSince } from "@shared/recently-added";
import { filterToolbar } from "@/features/library/components/filter-menu/toolbar-state";
import {
  addLocalDays,
  formatLocalDay,
  localDayPredicate,
} from "@/features/library/lib/local-day";
import { setQuery } from "@/features/library/state/view-store";
import { selectLibraryNav } from "./navigation";

const t = messages("library");

/** First and last local days that overlap Recently Added's rolling window. */
export function recentlyAddedDays(now = new Date()) {
  return {
    min: formatLocalDay(new Date(recentlyAddedSince(now.getTime()))),
    max: formatLocalDay(now),
  };
}

export function showRecentlyAddedOn(day: Date, now = new Date()): void {
  selectLibraryNav({ kind: "recentlyAdded" });
  setQuery({
    combinator: "and",
    rules: [localDayPredicate("savedAt", day, now)],
  });
  filterToolbar.setOpen(true);
}

export function buildRecentlyAddedMenuItems({
  hasItems,
  onChooseDate,
}: {
  hasItems: boolean;
  onChooseDate: () => void;
}): Array<MenuItemSpec> {
  return [
    {
      label: t("recentlyAddedTodayLabel"),
      icon: <IconCalendarCheck />,
      disabled: !hasItems,
      onClick: () => showRecentlyAddedOn(new Date()),
    },
    {
      label: t("recentlyAddedYesterdayLabel"),
      icon: <IconCalendarDate />,
      disabled: !hasItems,
      onClick: () => showRecentlyAddedOn(addLocalDays(new Date(), -1)),
    },
    {
      label: t("recentlyAddedChooseDateLabel"),
      icon: <IconCalendar />,
      disabled: !hasItems,
      onClick: onChooseDate,
    },
  ];
}
