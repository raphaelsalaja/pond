import type { RecentMenuEntry } from "../../shared/constants";
import { messages } from "../../shared/i18n";
import type { AppMenuContext, AppMenuItem } from "./types";

const t = messages("appMenu");

export function buildGoSection(context: AppMenuContext): AppMenuItem {
  const { accelerator, sendMenuAction } = context;

  return {
    label: t("goMenuLabel"),
    submenu: [
      {
        label: t("goBackLabel"),
        accelerator: accelerator("nav.back"),
        registerAccelerator: false,
        click: sendMenuAction("history.back"),
      },
      {
        label: t("goForwardLabel"),
        accelerator: accelerator("nav.forward"),
        registerAccelerator: false,
        click: sendMenuAction("history.forward"),
      },
      { type: "separator" },
      {
        label: t("goInboxLabel"),
        click: sendMenuAction("nav.inbox"),
      },
      {
        label: t("goAllSavesLabel"),
        accelerator: accelerator("nav.library"),
        registerAccelerator: false,
        click: sendMenuAction("nav.library"),
      },
      {
        label: t("goUncategorizedLabel"),
        click: sendMenuAction("nav.uncategorized"),
      },
      {
        label: t("goUntaggedLabel"),
        click: sendMenuAction("nav.untagged"),
      },
      {
        label: t("goTagsLabel"),
        click: sendMenuAction("nav.tags"),
      },
      { type: "separator" },
      {
        label: t("goSourcesLabel"),
        accelerator: accelerator("nav.sources"),
        registerAccelerator: false,
        click: sendMenuAction("nav.sources"),
      },
      {
        label: t("goDownloadsLabel"),
        accelerator: accelerator("nav.downloads"),
        registerAccelerator: false,
        click: sendMenuAction("nav.downloads"),
      },
      {
        label: t("goTrashLabel"),
        accelerator: accelerator("nav.trash"),
        registerAccelerator: false,
        click: sendMenuAction("nav.trash"),
      },
    ],
  };
}

export function buildHistorySection(
  context: AppMenuContext,
  recentEntries: Array<RecentMenuEntry>,
): AppMenuItem {
  return {
    label: t("historyMenuLabel"),
    submenu:
      recentEntries.length === 0
        ? [{ label: t("historyEmptyLabel"), enabled: false }]
        : [
            ...recentEntries.map((entry) => ({
              label: entry.title,
              click: context.openRecent(entry.id),
            })),
            { type: "separator" },
            {
              label: t("historyClearLabel"),
              click: context.sendMenuAction("history.clear"),
            },
          ],
  };
}
