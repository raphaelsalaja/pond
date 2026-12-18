import {
  IconCalendar,
  IconCircleCheck,
  IconCircleDashedClock,
  IconInbox,
  IconInboxMinus,
} from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import {
  addToInbox,
  isWaitingInInbox,
  markProcessed,
  removeFromInbox,
  snoozeSaves,
} from "@/features/saves/lib/inbox-actions";
import { openSnoozeDialog } from "@/features/saves/state/snooze-dialog";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { snoozeOptions } from "@/shared/lib/snooze";
import { glyph } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

function buildSnoozeItems(ids: ReadonlyArray<string>): Array<MenuItemSpec> {
  return [
    ...snoozeOptions().map((option): MenuItemSpec => ({
      label: option.label,
      icon: glyph(IconCircleDashedClock),
      onClick: () => void snoozeSaves(ids, option.until),
    })),
    { type: "separator" },
    {
      label: t("chooseDateAndTimeLabel"),
      icon: glyph(IconCalendar),
      shortcut: shortcutGlyphs("save.snooze"),
      onClick: () => openSnoozeDialog(ids),
    },
  ];
}

/** Only Saves already in the Inbox offer processing and snoozing; everything else offers a way in. */
export function buildInboxItems({
  saves,
}: SaveMenuContext): Array<MenuItemSpec> {
  const live = saves.filter((save) => !save.deletedAt);
  const waiting = live.filter(isWaitingInInbox).map((save) => save.id);
  const outside = live.filter((save) => save.inboxState !== "review");
  return [
    {
      label: t("markProcessedLabel"),
      icon: glyph(IconCircleCheck),
      shortcut: shortcutGlyphs("save.mark-processed"),
      hidden: waiting.length === 0,
      onClick: () => void markProcessed(waiting),
    },
    {
      type: "submenu",
      label: t("snoozeLabel"),
      icon: glyph(IconCircleDashedClock),
      hidden: waiting.length === 0,
      items: buildSnoozeItems(waiting),
    },
    {
      label: outside.every((save) => save.inboxState === "snoozed")
        ? t("returnToInboxLabel")
        : t("addToInboxLabel"),
      icon: glyph(IconInbox),
      hidden: outside.length === 0,
      onClick: () => void addToInbox(outside.map((save) => save.id)),
    },
    {
      label: t("removeFromInboxLabel"),
      icon: glyph(IconInboxMinus),
      hidden: waiting.length === 0,
      onClick: () => void removeFromInbox(waiting),
    },
  ];
}
