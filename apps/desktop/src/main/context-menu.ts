import { Menu } from "electron";
import type { MenuItemConstructorOptions, WebContents } from "electron";
import { messages } from "../shared/i18n";
import { sym } from "./lib/menu-symbol";

const t = messages("appMenu");

export function attachEditableContextMenu(contents: WebContents): void {
  contents.on("context-menu", (_event, params) => {
    if (!params.isEditable) return;

    const template: Array<MenuItemConstructorOptions> = [];

    for (const suggestion of params.dictionarySuggestions) {
      template.push({
        label: suggestion,
        click: () => contents.replaceMisspelling(suggestion),
      });
    }
    if (params.misspelledWord) {
      template.push(
        {
          ...sym("plus"),
          label: t("contextAddToDictionaryLabel"),
          click: () =>
            contents.session.addWordToSpellCheckerDictionary(
              params.misspelledWord,
            ),
        },
        { type: "separator" },
      );
    }

    template.push(
      {
        ...sym("scissors"),
        role: "cut",
        label: t("editCutLabel"),
        enabled: params.editFlags.canCut,
      },
      {
        ...sym("doc.on.doc"),
        role: "copy",
        label: t("editCopyLabel"),
        enabled: params.editFlags.canCopy,
      },
      {
        ...sym("doc.on.clipboard"),
        role: "paste",
        label: t("editPasteLabel"),
        enabled: params.editFlags.canPaste,
      },
      { type: "separator" },
      {
        ...sym("checkmark.square"),
        role: "selectAll",
        label: t("editSelectAllLabel"),
        enabled: params.editFlags.canSelectAll,
      },
    );

    Menu.buildFromTemplate(template).popup();
  });
}
