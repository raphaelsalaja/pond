import { IconExternalLink, IconGlobe, IconLink2 } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import {
  copyUrlsForSelection,
  openInBrowserForSelection,
} from "@/features/saves/lib/selection";
import { isHttpUrl, sourceUrl } from "@/features/saves/lib/url-list";
import type { Save } from "@/features/saves/types";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";
import { glyph, notifyCopy } from "./shared";

const t = messages("saveMenu");

export function copyPondLinks(ids: ReadonlyArray<string>): void {
  void window.pond
    .query("saves.copyInternalLinks", { ids: [...ids] })
    .then(() =>
      notify({
        id: "copy-pond-link",
        title: t("pondLinksCopiedMessage", { count: ids.length }),
      }),
    )
    .catch(() =>
      notify({ id: "copy-pond-link", title: t("copyPondLinkFailedMessage") }),
    );
}

/** The link actions of the Save menu, for surfaces that show Saves outside the Library, such as a Canvas or Downloads. */
export function buildSaveLinkItems(
  saves: ReadonlyArray<Save>,
): Array<MenuItemSpec> {
  const ids = saves.map((save) => save.id);
  return [
    {
      label: t("openOriginalInBrowserLabel"),
      icon: glyph(IconExternalLink),
      hidden: !saves.some((save) => isHttpUrl(save.url)),
      shortcut: shortcutGlyphs("save.open-url"),
      onClick: () => void openInBrowserForSelection(ids),
    },
    {
      label: t("copyUrlLabel"),
      icon: glyph(IconGlobe),
      hidden: !saves.some((save) => sourceUrl(save.url) !== null),
      shortcut: shortcutGlyphs("save.copy-url"),
      onClick: () => void copyUrlsForSelection(ids).then(notifyCopy),
    },
    {
      label: t("copyPondLinkLabel"),
      icon: glyph(IconLink2),
      hidden: saves.length === 0,
      onClick: () => copyPondLinks(ids),
    },
  ];
}
