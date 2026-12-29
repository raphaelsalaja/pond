import { IconDots } from "@pond/icons";
import { Button, Dialog, Menu } from "@pond/ui";
import { messages } from "@shared/i18n";
import type {
  RemoteFolder,
  RemoteLibraryApi,
  RemoteOrganizeInput,
} from "@shared/remote-library-contracts";
import {
  REMOTE_FOLDER_NAME_MAX,
  REMOTE_ORGANIZE_LIMITS_ERROR,
} from "@shared/remote-library-contracts";
import type { CSSProperties } from "react";
import styles from "./styles.module.css";

const menus = messages("libraryMenus");
const library = messages("library");

interface FoldersProps {
  api: RemoteLibraryApi;
  folders: ReadonlyArray<RemoteFolder>;
  /** Called after the server applied a change, to read the folders and Saves again. */
  onChanged: () => void | Promise<void>;
}

interface RowStyle extends CSSProperties {
  "--depth": number;
}

function indent(depth: number): RowStyle {
  return { "--depth": depth };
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
export function Folders({ api, folders, onChanged }: FoldersProps) {
  /** A refusal is thrown, so the dialog stays open and shows the reason. */
  const send = async (input: RemoteOrganizeInput) => {
    /** Said here too, so a long name is refused in the dialog and never cut short. */
    if ("name" in input && input.name.trim().length > REMOTE_FOLDER_NAME_MAX) {
      throw new Error(REMOTE_ORGANIZE_LIMITS_ERROR);
    }
    const result = await api.organize(input);
    if (!result.ok) throw new Error(result.error);
    await onChanged();
  };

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
      onConfirm: () => send({ kind: "folder.delete", id: folder.id }),
    });

  return (
    <nav className={styles.root} aria-label="Folders">
      <div className={styles.head}>
        <h2 className={styles.title}>Folders</h2>
        <Button size="sm" variant="ghost" onClick={() => create(null)}>
          {menus("newFolderLabel")}
        </Button>
      </div>
      {folders.length === 0 ? (
        <p className={styles.empty}>No folders yet.</p>
      ) : (
        <ul className={styles.list}>
          {folderRows(folders).map(({ folder, depth }) => (
            <li key={folder.id} className={styles.row} style={indent(depth)}>
              <span className={styles.name}>{folder.name}</span>
              <span className={styles.count}>{folder.count}</span>
              <Menu.Root>
                <Menu.Trigger
                  icon
                  size="sm"
                  variant="ghost"
                  aria-label={`Actions for ${folder.name}`}
                >
                  <IconDots />
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Positioner>
                    <Menu.Popup>
                      <Menu.Item onClick={() => rename(folder)}>
                        <Menu.ItemLabel>
                          {menus("folderRenameLabel")}
                        </Menu.ItemLabel>
                      </Menu.Item>
                      <Menu.Item onClick={() => create(folder)}>
                        <Menu.ItemLabel>
                          {menus("folderNewSubfolderLabel")}
                        </Menu.ItemLabel>
                      </Menu.Item>
                      <Menu.Separator />
                      <Menu.Item
                        variant="destructive"
                        onClick={() => remove(folder)}
                      >
                        <Menu.ItemLabel>
                          {menus("folderRemoveLabel")}
                        </Menu.ItemLabel>
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
