import { Dialog } from "@pond/ui";
import { messages } from "@shared/i18n";
import type {
  RemoteFolder,
  RemoteLibraryApi,
  RemoteOrganizeInput,
  RemoteScope,
} from "@shared/remote-library-contracts";
import {
  REMOTE_FOLDER_NAME_MAX,
  REMOTE_ORGANIZE_LIMITS_ERROR,
} from "@shared/remote-library-contracts";
import { sameScope, SidebarRow, SidebarSection } from "../sidebar";

const menus = messages("libraryMenus");
const library = messages("library");

interface FoldersProps {
  api: RemoteLibraryApi;
  folders: ReadonlyArray<RemoteFolder>;
  /** What the list of Saves is narrowed to. */
  selected: RemoteScope | null;
  onSelect: (scope: RemoteScope) => void;
  /** Called after the server applied a change, to read the sidebar and Saves again. `gone` is what no longer exists. */
  onChanged: (gone?: RemoteScope) => void | Promise<void>;
}

interface Row {
  folder: RemoteFolder;
  depth: number;
}

/** The folders as a tree read top to bottom. A folder whose parent is missing shows at the top level. */
function folderRows(folders: ReadonlyArray<RemoteFolder>): Array<Row> {
  const ids = new Set(folders.map((folder) => folder.id));
  const children = new Map<string | null, Array<RemoteFolder>>();
  for (const folder of folders) {
    const parent =
      folder.parentId && ids.has(folder.parentId) ? folder.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), folder]);
  }
  const rows: Array<Row> = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const folder of children.get(parent) ?? []) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      rows.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

/** Lists the server's folders as a tree, and creates, renames and removes them there. */
export function Folders({
  api,
  folders,
  selected,
  onSelect,
  onChanged,
}: FoldersProps) {
  /** A refusal is thrown, so the dialog stays open and shows the reason. */
  const send = async (input: RemoteOrganizeInput, gone?: RemoteScope) => {
    /** Said here too, so a long name is refused in the dialog and never cut short. */
    if ("name" in input && input.name.trim().length > REMOTE_FOLDER_NAME_MAX) {
      throw new Error(REMOTE_ORGANIZE_LIMITS_ERROR);
    }
    const result = await api.organize(input);
    if (!result.ok) throw new Error(result.error);
    await onChanged(gone);
  };

  /** A Smart Folder that keeps showing whatever is in this folder. */
  const smart = (folder: RemoteFolder) =>
    Dialog.prompt({
      title: "New Smart Folder",
      placeholder: "Smart Folder name",
      initialValue: folder.name,
      confirmLabel: "Create",
      confirmVariant: "primary",
      emptyError: "Enter a name.",
      onConfirm: (name) =>
        send({
          kind: "view.create",
          name,
          from: { kind: "folder", id: folder.id },
        }),
    });

  const create = (parent: RemoteFolder | null) =>
    Dialog.prompt({
      title: parent
        ? menus("folderNewSubfolderLabel")
        : menus("newFolderLabel"),
      placeholder: library("folderNameAccessibleName"),
      confirmLabel: "Create",
      confirmVariant: "primary",
      emptyError: "Enter a folder name.",
      onConfirm: (name) =>
        send({
          kind: "folder.create",
          name,
          parentId: parent?.id ?? null,
        }),
    });

  const rename = (folder: RemoteFolder) =>
    Dialog.prompt({
      title: "Rename Folder",
      placeholder: library("folderNameAccessibleName"),
      initialValue: folder.name,
      confirmLabel: menus("folderRenameLabel"),
      confirmVariant: "primary",
      emptyError: "Enter a folder name.",
      onConfirm: (name) =>
        send({
          kind: "folder.rename",
          id: folder.id,
          name,
        }),
    });

  /**
   * Asks first, as the Library window does. It leaves out that window's option to move the Saves
   * to Trash: this window couldn't bring them back, and a server empties Trash on a schedule.
   */
  const remove = (folder: RemoteFolder) =>
    Dialog.confirm({
      title: menus("folderRemoveTitle", { name: folder.name }),
      description:
        "Its subfolders are removed too. Saves stay in the Library and move to Uncategorized.",
      confirmLabel: menus("folderRemoveConfirmLabel"),
      confirmVariant: "destructive",
      onConfirm: () =>
        send(
          { kind: "folder.delete", id: folder.id },
          { kind: "folder", id: folder.id },
        ),
    });

  return (
    <SidebarSection
      label="Folders"
      action={{ label: menus("newFolderLabel"), run: () => create(null) }}
      empty="No folders yet."
      rows={folderRows(folders).map(({ folder, depth }) => {
        const scope: RemoteScope = { kind: "folder", id: folder.id };
        return (
          <SidebarRow
            key={folder.id}
            name={folder.name}
            count={folder.count}
            depth={depth}
            subject={folder.name}
            open={sameScope(selected, scope)}
            onOpen={() => onSelect(scope)}
            actions={[
              { label: menus("folderRenameLabel"), run: () => rename(folder) },
              {
                label: menus("folderNewSubfolderLabel"),
                run: () => create(folder),
              },
              { label: "New Smart Folder", run: () => smart(folder) },
              {
                label: menus("folderRemoveLabel"),
                destructive: true,
                separated: true,
                run: () => remove(folder),
              },
            ]}
          />
        );
      })}
    />
  );
}
