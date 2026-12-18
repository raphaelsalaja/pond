import type { MenuActionId } from "../../shared/constants";
import { messages } from "../../shared/i18n";
import type { AppMenuContext, AppMenuItem } from "./types";

const t = messages("appMenu");

const RATINGS = [0, 1, 2, 3, 4, 5] as const;

function ratingLabel(rating: (typeof RATINGS)[number]): string {
  return rating === 0
    ? t("organizeNoRatingLabel")
    : t("organizeStarsLabel", { count: rating });
}

export function buildOrganizeSection(context: AppMenuContext): AppMenuItem {
  const { accelerator, sendMenuAction } = context;
  return {
    label: t("organizeMenuLabel"),
    submenu: [
      {
        label: t("organizeRatingLabel"),
        submenu: RATINGS.map((rating) => ({
          label: ratingLabel(rating),
          accelerator: accelerator(`save.rate-${rating}`),
          registerAccelerator: false,
          click: sendMenuAction(
            `organize.rating.${rating}` satisfies MenuActionId,
          ),
        })),
      },
      {
        label: t("organizeFavoriteLabel"),
        accelerator: accelerator("save.favorite"),
        registerAccelerator: false,
        click: sendMenuAction("organize.favorite"),
      },
      { type: "separator" },
      {
        label: t("organizeAddToFoldersLabel"),
        accelerator: accelerator("save.assign-folders"),
        registerAccelerator: false,
        click: sendMenuAction("organize.add-to-folders"),
      },
      {
        label: t("organizeAddToMultipleFoldersLabel"),
        accelerator: accelerator("save.assign-multiple-folders"),
        registerAccelerator: false,
        click: sendMenuAction("organize.add-to-multiple-folders"),
      },
      {
        label: t("organizeAddToRecentFolderLabel"),
        accelerator: accelerator("save.add-to-recent-folder"),
        registerAccelerator: false,
        click: sendMenuAction("organize.add-to-recent-folder"),
      },
      {
        label: t("organizeAddToLastUsedFolderLabel"),
        accelerator: accelerator("save.add-to-last-folder"),
        registerAccelerator: false,
        click: sendMenuAction("organize.add-to-last-folder"),
      },
      {
        label: t("organizeRemoveFromCurrentFolderLabel"),
        click: sendMenuAction("save.remove-current-folder"),
      },
      { type: "separator" },
      {
        label: t("organizeAddTagsLabel"),
        accelerator: accelerator("save.add-tag"),
        registerAccelerator: false,
        click: sendMenuAction("organize.add-tag"),
      },
      {
        label: t("organizeCopyTagsLabel"),
        accelerator: accelerator("save.copy-tags"),
        registerAccelerator: false,
        click: sendMenuAction("organize.copy-tags"),
      },
      {
        label: t("organizePasteTagsLabel"),
        accelerator: accelerator("save.paste-tags"),
        registerAccelerator: false,
        click: sendMenuAction("organize.paste-tags"),
      },
      {
        label: t("organizeClearTagsLabel"),
        click: sendMenuAction("organize.clear-tags"),
      },
      { type: "separator" },
      {
        label: t("organizeMarkProcessedLabel"),
        accelerator: accelerator("save.mark-processed"),
        registerAccelerator: false,
        click: sendMenuAction("organize.mark-processed"),
      },
      {
        label: t("organizeSnoozeLabel"),
        accelerator: accelerator("save.snooze"),
        registerAccelerator: false,
        click: sendMenuAction("organize.snooze"),
      },
    ],
  };
}
