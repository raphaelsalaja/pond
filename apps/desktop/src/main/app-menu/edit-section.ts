import type { MenuActionId } from "../../shared/constants";
import { messages } from "../../shared/i18n";
import type { AppMenuContext, AppMenuItem } from "./types";

const t = messages("appMenu");
const engines = messages("saveMenu");

/** Engines with an official Chinese name take it from the catalog; the rest keep their brand. */
function reverseImageEngines() {
  return [
    ["Google Lens", "google-lens"],
    [engines("reverseImageBingLabel"), "bing"],
    ["Yandex", "yandex"],
    ["TinEye", "tineye"],
    ["SauceNAO", "saucenao"],
    [engines("reverseImageBaiduLabel"), "baidu"],
    [engines("reverseImageSogouLabel"), "sogou"],
  ] as const;
}

export function buildEditSection(
  context: AppMenuContext,
  settingsItem: AppMenuItem,
): AppMenuItem {
  const { accelerator, sendMenuAction } = context;

  return {
    label: t("editMenuLabel"),
    submenu: [
      {
        label: t("editUndoLabel"),
        accelerator: "CmdOrCtrl+Z",
        click: context.edit.undo,
      },
      {
        label: t("editRedoLabel"),
        accelerator: "CmdOrCtrl+Shift+Z",
        click: context.edit.redo,
      },
      { type: "separator" },
      {
        label: t("editCutLabel"),
        accelerator: "CmdOrCtrl+X",
        click: context.edit.cut,
      },
      {
        label: t("editCopyLabel"),
        accelerator: "CmdOrCtrl+C",
        click: context.edit.copy,
      },
      {
        label: t("editPasteLabel"),
        accelerator: "CmdOrCtrl+V",
        click: context.edit.paste,
      },
      {
        label: t("editSelectAllLabel"),
        accelerator: "CmdOrCtrl+A",
        registerAccelerator: false,
        click: context.edit.selectAll,
      },
      { type: "separator" },
      {
        label: t("editSelectAllSavesLabel"),
        accelerator: accelerator("grid.select-all"),
        registerAccelerator: false,
        click: sendMenuAction("selection.select-all"),
      },
      {
        label: t("editDeselectAllLabel"),
        accelerator: accelerator("grid.clear"),
        registerAccelerator: false,
        click: sendMenuAction("selection.clear"),
      },
      {
        label: t("editInvertSelectionLabel"),
        click: sendMenuAction("selection.invert"),
      },
      { type: "separator" },
      {
        label: t("editCopySaveLabel"),
        submenu: [
          {
            label: t("editCopyMediaLabel"),
            accelerator: accelerator("save.copy-image"),
            registerAccelerator: false,
            click: sendMenuAction("save.copy-media"),
          },
          {
            label: t("editCopyUrlLabel"),
            accelerator: accelerator("save.copy-url"),
            registerAccelerator: false,
            click: sendMenuAction("save.copy-url"),
          },
          {
            label: t("editCopyPondLinkLabel"),
            click: sendMenuAction("save.copy-pond-link"),
          },
          {
            label: t("editCopyNameLabel"),
            click: sendMenuAction("save.copy-name"),
          },
          {
            label: t("editCopyFilePathLabel"),
            click: sendMenuAction("save.copy-file-path"),
          },
          {
            label: t("editCopySaveIdLabel"),
            accelerator: accelerator("save.copy-id"),
            registerAccelerator: false,
            click: sendMenuAction("save.copy-id"),
          },
        ],
      },
      { type: "separator" },
      {
        label: t("editSearchCurrentViewLabel"),
        accelerator: accelerator("library.find"),
        registerAccelerator: false,
        click: sendMenuAction("find.search"),
      },
      {
        label: t("editSearchAllSavesLabel"),
        click: sendMenuAction("find.search-all"),
      },
      {
        label: t("editSearchPondLabel"),
        accelerator: accelerator("library.search"),
        registerAccelerator: false,
        click: sendMenuAction("library.search"),
      },
      {
        label: t("editSearchByImageLabel"),
        submenu: [
          {
            label: t("editSimilarSavesLabel"),
            click: sendMenuAction("find.visual-search"),
          },
          { type: "separator" },
          ...reverseImageEngines().map(([label, engine]) => ({
            label,
            click: sendMenuAction(
              `find.reverse-image.${engine}` satisfies MenuActionId,
            ),
          })),
        ],
      },
      ...(!context.isMac ? [{ type: "separator" as const }, settingsItem] : []),
    ],
  };
}
