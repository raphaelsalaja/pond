import { EMPTY_QUERY } from "@pond/schema/filters/types";
import { Dialog } from "@pond/ui";
import type {
  RemoteFolder,
  RemoteLibraryApi,
  RemoteScope,
  RemoteTag,
  RemoteTagGroup,
  RemoteView,
} from "@shared/remote-library-contracts";
import { useMemo, useState } from "react";
import { newRule, ruleChoices } from "@/shared/components/conditions-editor";
import { RulesDialog } from "../rules";
import { sameScope, SidebarRow, SidebarSection } from "../sidebar";

interface SmartFoldersProps {
  api: RemoteLibraryApi;
  views: ReadonlyArray<RemoteView>;
  /** The server's folders, tags and tag groups, offered as values in a Smart Folder's rules. */
  folders: ReadonlyArray<RemoteFolder>;
  tags: ReadonlyArray<RemoteTag>;
  groups: ReadonlyArray<RemoteTagGroup>;
  /** What the list of Saves is narrowed to. */
  selected: RemoteScope | null;
  onSelect: (scope: RemoteScope) => void;
  /** Called after the server applied a change, to read the sidebar and Saves again. `gone` is what no longer exists. */
  onChanged: (gone?: RemoteScope) => void | Promise<void>;
}

/** Lists the server's Smart Folders, opens them, and makes, edits, renames and removes them there. */
export function SmartFolders({
  api,
  views,
  folders,
  tags,
  groups,
  selected,
  onSelect,
  onChanged,
}: SmartFoldersProps) {
  /** The Smart Folder whose rules are open, or "new" for one being made. */
  const [editor, setEditor] = useState<RemoteView | "new" | null>(null);
  const choices = useMemo(
    () => ruleChoices({ folders, tags, tagGroups: groups }),
    [folders, tags, groups],
  );
  const saveRules = async (name: string, query: RemoteView["query"]) => {
    const result = await api.organize(
      editor === "new" || editor === null
        ? { kind: "view.create", name, from: { kind: "rules", query } }
        : { kind: "view.update", id: editor.id, query },
    );
    if (!result.ok) return result.error;
    await onChanged();
    return null;
  };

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
          name,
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
      action={{ label: "New Smart Folder", run: () => setEditor("new") }}
      empty="Make one here, or from a folder's or a tag's menu."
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
              { label: "Edit Rules", run: () => setEditor(view) },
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
    >
      {editor ? (
        <RulesDialog
          key={editor === "new" ? "new" : editor.id}
          editing={editor === "new" ? undefined : editor}
          query={
            editor === "new"
              ? { ...EMPTY_QUERY, rules: [newRule()] }
              : editor.query
          }
          choices={choices}
          onSave={saveRules}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </SidebarSection>
  );
}
