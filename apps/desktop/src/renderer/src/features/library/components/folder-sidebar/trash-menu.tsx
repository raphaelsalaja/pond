import { IconTrashXmark, IconUndo } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { confirmEmptyTrash } from "@/features/saves";

const t = messages("library");

export function buildTrashMenuItems(hasItems: boolean): Array<MenuItemSpec> {
  return [
    {
      label: t("trashEmptyLabel"),
      icon: <IconTrashXmark />,
      variant: "destructive",
      disabled: !hasItems,
      onClick: confirmEmptyTrash,
    },
    {
      label: t("trashRestoreAllLabel"),
      icon: <IconUndo />,
      disabled: !hasItems,
      onClick: () => {
        void window.pond.query("saves.restoreAll", {});
      },
    },
  ];
}
