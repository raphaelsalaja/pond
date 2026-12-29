import { Dialog } from "@pond/ui";
import { REMOTE_FOLDER_NAME_MAX } from "@shared/remote-library-contracts";
import type {
  RemoteLibraryApi,
  RemoteScope,
  RemoteView,
} from "@shared/remote-library-contracts";
import { sameScope, SidebarRow, SidebarSection } from "../sidebar";

interface SmartFoldersProps {
  api: RemoteLibraryApi;
  views: ReadonlyArray<RemoteView>;
  /** What the list of Saves is narrowed to. */
  selected: RemoteScope | null;
  onSelect: (scope: RemoteScope) => void;
  /** Called after the server applied a change, to read the sidebar and Saves again. `gone` is what no longer exists. */
  onChanged: (gone?: RemoteScope) => void | Promise<void>;
}

/** Lists the server's Smart Folders, opens them, and renames and removes them there. */
export function SmartFolders({
  api,
  views,
  selected,
  onSelect,
  onChanged,
}: SmartFoldersProps) {
  const rename = (view: RemoteView) =>
    Dialog.prompt({
      title: "Rename Smart Folder",
      placeholder: "Smart Folder name",
      initialValue: view.name,
      confirmLabel: "Rename",
      confirmVariant: "primary",
      emptyError: "Enter a name.",
      /** A refusal is thrown, so the dialog stays open and shows the reason. */
      onConfirm: async (name) => {
        const result = await api.organize({
          kind: "view.rename",
          id: view.id,
          name: name.slice(0, REMOTE_FOLDER_NAME_MAX),
        });
        if (!result.ok) throw new Error(result.error);
        await onChanged();
      },
    });

  const remove = (view: RemoteView) =>
    Dialog.confirm({
      title: `Remove "${view.name}"`,
      description: "Its Saves stay in the Library.",
      confirmLabel: "Remove",
      confirmVariant: "destructive",
      onConfirm: async () => {
        const result = await api.organize({ kind: "view.delete", id: view.id });
        if (!result.ok) throw new Error(result.error);
        await onChanged({ kind: "view", id: view.id });
      },
    });

  return (
    <SidebarSection
      label="Smart Folders"
      empty="Make one from a folder's or a tag's menu."
      rows={views.map((view) => {
        const scope: RemoteScope = { kind: "view", id: view.id };
        return (
          <SidebarRow
            key={view.id}
            name={view.name}
            subject={`Smart Folder ${view.name}`}
            open={sameScope(selected, scope)}
            onOpen={() => onSelect(scope)}
            actions={[
              { label: "Rename", run: () => rename(view) },
              {
                label: "Remove Smart Folder",
                destructive: true,
                separated: true,
                run: () => remove(view),
              },
            ]}
          />
        );
      })}
    />
  );
}
