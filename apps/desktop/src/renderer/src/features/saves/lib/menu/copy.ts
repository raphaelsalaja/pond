import {
  IconBinary,
  IconChatBubble,
  IconCopy,
  IconGlobe,
  IconImage,
  IconLink2,
  IconPath,
  IconTag,
  IconText,
} from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { isThumbnailKind } from "@shared/save-file-names";
import {
  copyBase64,
  copyFilePath,
  copyName,
  copyPrimaryMedia,
  copyTags,
  copyThumbnail,
  copyUrl,
} from "@/features/saves/lib/actions";
import {
  copyFilePathsForSelection,
  copyFilesForSelection,
  copyNamesForSelection,
  copyTagsForSelection,
  copyUrlsForSelection,
} from "@/features/saves/lib/selection";
import { sourceUrl } from "@/features/saves/lib/url-list";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";
import { copyPondLinks } from "./links";
import { glyph, notifyCopy, submenuHidden } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

export function buildCopyItems({
  save,
  ids,
  batch,
  copyLabel,
  hasFiles,
  fileIndex,
  hasSourceUrl,
  hasTags,
  allTrashed,
}: SaveMenuContext): Array<MenuItemSpec> {
  const more: Array<MenuItemSpec> = [
    {
      label: t("copyThumbnailLabel"),
      icon: glyph(IconImage),
      hidden: batch || !save.files.some((file) => isThumbnailKind(file.kind)),
      onClick: () => void copyThumbnail(save),
    },
    {
      label: t("copyAsBase64Label"),
      icon: glyph(IconBinary),
      hidden: batch || !hasFiles,
      onClick: () => void copyBase64(save, fileIndex),
    },
    {
      label: t("copyPondLinkLabel"),
      icon: glyph(IconLink2),
      onClick: () => copyPondLinks(ids),
    },
  ];

  return [
    {
      label: t("copyNameLabel"),
      icon: glyph(IconText),
      onClick: () => {
        if (batch) void copyNamesForSelection(ids).then(notifyCopy);
        else void copyName(save);
      },
    },
    {
      id: "copy-primary",
      label: copyLabel,
      icon: glyph(IconCopy),
      hidden: !hasFiles,
      shortcut: shortcutGlyphs("save.copy-image"),
      onClick: () => {
        if (batch) void copyFilesForSelection(ids);
        else void copyPrimaryMedia(save, fileIndex);
      },
    },
    {
      label: t("copyUrlLabel"),
      icon: glyph(IconGlobe),
      hidden: !hasSourceUrl,
      shortcut: shortcutGlyphs("save.copy-url"),
      onClick: () => {
        if (batch) {
          void copyUrlsForSelection(ids).then(notifyCopy);
          return;
        }
        const url = sourceUrl(save.url);
        if (url) void copyUrl(url);
      },
    },
    {
      label: t("copyPromptLabel"),
      icon: glyph(IconChatBubble),
      keywords: "agent ai chat context markdown",
      hidden: allTrashed,
      onClick: () => {
        void window.pond
          .query("saves.copyPrompt", { ids })
          .then((result) =>
            notify({
              id: "copy-prompt",
              title: result.ok
                ? t("promptCopiedMessage")
                : t("copyPromptFailedMessage"),
            }),
          )
          .catch(() =>
            notify({ id: "copy-prompt", title: t("copyPromptFailedMessage") }),
          );
      },
    },
    {
      label: t("copyFilePathLabel"),
      icon: glyph(IconPath),
      hidden: !hasFiles,
      onClick: () => {
        if (batch) {
          void copyFilePathsForSelection(ids).then(notifyCopy);
          return;
        }
        void copyFilePath(save, fileIndex);
      },
    },
    {
      type: "submenu",
      label: t("copyOptionsLabel"),
      icon: glyph(IconCopy),
      hidden: submenuHidden(more),
      items: more,
    },
    {
      label: t("copyTagsLabel"),
      icon: glyph(IconTag),
      hidden: !hasTags,
      shortcut: shortcutGlyphs("save.copy-tags"),
      onClick: () => {
        if (batch) {
          void copyTagsForSelection(ids);
        } else {
          copyTags(save);
        }
      },
    },
  ];
}
