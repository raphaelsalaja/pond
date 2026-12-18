import { IconArrowUpRight } from "@pond/icons";
import { messages } from "@shared/i18n";
import { flushSync } from "react-dom";
import { buildSaveMenu, selectOnlySave } from "@/features/saves";
import { selection } from "@/features/saves/navigation";
import type { Save } from "@/features/saves/types";
import { tagClipboard } from "@/features/tags";
import { withFolderCreate } from "./folder-create";
import { specEntries } from "./spec-entries";
import type { MenuEntry } from "./types";

const t = messages("commandMenu");
const saveMenu = messages("saveMenu");

/** Right-click selects the Save first; the menu does the same so selection-based actions like Add Tags hit it. */
function onSave(entry: MenuEntry, focus: () => void): MenuEntry {
  const { run, page, nested } = entry;
  return {
    ...entry,
    nested: nested?.map((child) => onSave(child, focus)),
    run:
      run &&
      (() => {
        focus();
        run();
      }),
    page:
      page &&
      (() => {
        const next = page();
        return next.kind === "actions"
          ? {
              ...next,
              entries: next.entries.map((child) => onSave(child, focus)),
            }
          : next;
      }),
  };
}

export function saveActions(
  save: Save,
  options: { openId: string | null; onOpenSave: (id: string) => void },
): Array<MenuEntry> {
  const { openId, onOpenSave } = options;
  const select = () => {
    if (!selection.has(save.id)) flushSync(() => selectOnlySave(save.id));
  };
  const items = buildSaveMenu(save, {
    clipboardEmpty: tagClipboard.get().length === 0,
    opened: false,
  });
  const entries = specEntries(items, "", `save:${save.id}`).flatMap((entry) => {
    if (entry.label === saveMenu("openSaveLabel")) return [];
    /** The open Save's pane owns the title field, so renaming another Save opens it first. */
    if (
      entry.label === saveMenu("renameLabel") &&
      openId &&
      openId !== save.id
    ) {
      return [onSave(entry, () => onOpenSave(save.id))];
    }
    return [onSave(withFolderCreate(entry, [save.id]), select)];
  });
  return [
    {
      id: "action:open",
      group: "",
      label: t("openSaveLabel"),
      icon: <IconArrowUpRight aria-hidden />,
      keywords: "view show",
      run: () => onOpenSave(save.id),
    },
    ...entries,
  ];
}
