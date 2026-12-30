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
import { useState } from "react";
import {
  sameScope,
  SidebarError,
  SidebarRow,
  SidebarSection,
} from "../sidebar";
import type { SidebarAction } from "../sidebar";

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

/** A folder's name with the folders it is in, so two folders of one name read apart. */
function pathOf(folders: ReadonlyArray<RemoteFolder>, folder: RemoteFolder) {
  const names = [folder.name];
  const seen = new Set([folder.id]);
  let parent = folders.find((entry) => entry.id === folder.parentId);
  while (parent && !seen.has(parent.id)) {
    names.unshift(parent.name);
    seen.add(parent.id);
    const above = parent.parentId;
    parent = folders.find((entry) => entry.id === above);
  }
  return names.join(" / ");
}

/** Whether `id` is `ancestor` or somewhere inside it. */
function isWithin(
  folders: ReadonlyArray<RemoteFolder>,
  id: string,
  ancestor: string,
) {
  const seen = new Set<string>();
  let current: string | null = id;
  while (current && !seen.has(current)) {
    if (current === ancestor) return true;
    seen.add(current);
    const at: string = current;
    current = folders.find((entry) => entry.id === at)?.parentId ?? null;
  }
  return false;
}

/** Lists the server's folders as a tree, and creates, renames, moves and removes them there. */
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

  /** A move has no dialog to hold its refusal, so the reason shows under the folders. */
  const [error, setError] = useState<string | null>(null);
  const move = (
    folder: RemoteFolder,
    parentId: string | null,
    beforeId?: string,
  ) => {
    setError(null);
    void send({ kind: "folder.move", id: folder.id, parentId, beforeId }).catch(
      (cause: unknown) =>
        setError(
          cause instanceof Error
            ? cause.message
            : "Pond couldn't send that change. Try again.",
        ),
    );
  };

  /**
   * Where a folder can go and how it can be reordered. Moving is undone by moving it back,
   * so it doesn't ask first. A folder can't go into itself or its own subfolders.
   */
  const moves = (folder: RemoteFolder): Array<SidebarAction> => {
    const ids = new Set(folders.map((entry) => entry.id));
    const parentOf = (entry: RemoteFolder) =>
      entry.parentId && ids.has(entry.parentId) ? entry.parentId : null;
    const parentId = parentOf(folder);
    const siblings = folders.filter((entry) => parentOf(entry) === parentId);
    const at = siblings.findIndex((entry) => entry.id === folder.id);
    const places = [
      ...(parentId === null
        ? []
        : [{ label: "Top Level", run: () => move(folder, null) }]),
      ...folders.flatMap((entry) =>
        entry.id === parentId || isWithin(folders, entry.id, folder.id)
          ? []
          : [
              {
                label: pathOf(folders, entry),
                run: () => move(folder, entry.id),
              },
            ],
      ),
    ];
    const above = siblings[at - 1];
    const below = siblings[at + 1];
    return [
      ...(places.length > 0
        ? [{ label: menus("folderMoveToLabel"), choices: places }]
        : []),
      ...(above
        ? [{ label: "Move Up", run: () => move(folder, parentId, above.id) }]
        : []),
      ...(below
        ? [
            {
              label: "Move Down",
              run: () => move(folder, parentId, siblings[at + 2]?.id),
            },
          ]
        : []),
    ];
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
              ...moves(folder),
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
    >
      {error ? <SidebarError>{error}</SidebarError> : null}
    </SidebarSection>
  );
}
