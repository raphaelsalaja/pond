import { IconTrash, IconTrashXmark, IconUndo } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { purgeSave, untrashSave } from "@/features/saves/lib/mutate";
import {
  deleteSelectionForever,
  restoreSelection,
} from "@/features/saves/lib/selection";
import {
  moveSavesToTrash,
  moveSelectionToTrash,
} from "@/features/saves/lib/triage";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { glyph } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

export function buildTrashItems({
  save,
  ids,
  batch,
  allTrashed,
}: SaveMenuContext): Array<MenuItemSpec> {
  return allTrashed
    ? [
        {
          label: t("restoreFromTrashLabel"),
          icon: glyph(IconUndo),
          shortcut: shortcutGlyphs("save.restore"),
          onClick: () => {
            if (batch) void restoreSelection(ids);
            else void untrashSave(save.id);
          },
        },
        {
          label: t("deleteForeverLabel"),
          icon: glyph(IconTrash),
          variant: "destructive",
          shortcut: shortcutGlyphs("save.delete-forever"),
          onClick: () => {
            if (batch) void deleteSelectionForever(ids);
            else void purgeSave(save.id);
          },
        },
      ]
    : [
        {
          label: t("moveToTrashLabel"),
          icon: glyph(IconTrashXmark),
          variant: "destructive",
          shortcut: shortcutGlyphs("save.trash"),
          onClick: () => {
            if (batch) void moveSelectionToTrash(ids);
            else void moveSavesToTrash([save.id]);
          },
        },
      ];
}
