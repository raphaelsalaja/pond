import { IconFolderPlus } from "@pond/icons";
import { messages } from "@shared/i18n";
import { folders } from "@/features/library/state/folders";
import { createFolderWithSaves, hasFolderNamed } from "@/features/saves";
import type { MenuEntry } from "./types";

const t = messages("commandMenu");
const saveMenu = messages("saveMenu");

const ADD_TO_FOLDERS = saveMenu("addToFoldersLabel");
const NEW_FOLDER = saveMenu("newFolderLabel");

/** Add to Folders offers Create “Name” for a name no folder has, as the Folder Picker does, and New Folder steps aside once you type. */
export function withFolderCreate(
  entry: MenuEntry,
  ids: ReadonlyArray<string>,
): MenuEntry {
  const { page } = entry;
  if (entry.label !== ADD_TO_FOLDERS || !page) return entry;
  return {
    ...entry,
    page: () => {
      const next = page();
      if (next.kind !== "actions") return next;
      return {
        ...next,
        entries: next.entries.map((child) =>
          child.label === NEW_FOLDER
            ? { ...child, hideWhileSearching: true }
            : child,
        ),
        create: (query) => {
          const name = query.trim();
          if (!name || hasFolderNamed(folders.snapshot(), name)) return null;
          return {
            id: `${next.key}:create`,
            group: "",
            label: t("createFolderLabel", { name }),
            icon: <IconFolderPlus aria-hidden />,
            run: () => void createFolderWithSaves(ids, name),
          };
        },
      };
    },
  };
}
