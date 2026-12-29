import { Dialog } from "@pond/ui";
import { REMOTE_FOLDER_NAME_MAX } from "@shared/remote-library-contracts";
import type {
  RemoteLibraryApi,
  RemoteOrganizeInput,
  RemoteScope,
  RemoteTag,
  RemoteTagGroup,
} from "@shared/remote-library-contracts";
import { useState } from "react";
import {
  sameScope,
  SidebarError,
  SidebarNote,
  SidebarRow,
  SidebarSection,
} from "../sidebar";
import type { SidebarAction } from "../sidebar";

/** The most tags the sidebar lists, most used first. */
const SHOWN_TAGS = 200;

interface TagManagerProps {
  api: RemoteLibraryApi;
  tags: ReadonlyArray<RemoteTag>;
  groups: ReadonlyArray<RemoteTagGroup>;
  /** What the list of Saves is narrowed to. */
  selected: RemoteScope | null;
  onSelect: (scope: RemoteScope) => void;
  /** Called after the server applied a change, to read the sidebar and Saves again. `gone` is what no longer exists. */
  onChanged: (gone?: RemoteScope) => void | Promise<void>;
}

/** Lists the server's tags and tag groups, and renames, merges, groups and removes them there. */
export function TagManager({
  api,
  tags,
  groups,
  selected,
  onSelect,
  onChanged,
}: TagManagerProps) {
  const [error, setError] = useState<string | null>(null);

  /** A refusal is thrown, so the dialog stays open and shows the reason. */
  const send = async (input: RemoteOrganizeInput, gone?: RemoteScope) => {
    const result = await api.organize(input);
    if (!result.ok) throw new Error(result.error);
    await onChanged(gone);
  };

  /** A change with no dialog to hold its refusal shows it under the groups instead. */
  const sendNow = (input: RemoteOrganizeInput) => {
    setError(null);
    void send(input).catch((cause: unknown) =>
      setError(
        cause instanceof Error
          ? cause.message
          : "Pond couldn't send that change. Try again.",
      ),
    );
  };

  const ask = (options: {
    title: string;
    placeholder: string;
    confirmLabel: string;
    initialValue?: string;
    change: (value: string) => RemoteOrganizeInput;
    /** What the change removes or renames away. */
    gone?: RemoteScope;
  }) =>
    Dialog.prompt({
      title: options.title,
      placeholder: options.placeholder,
      initialValue: options.initialValue,
      confirmLabel: options.confirmLabel,
      confirmVariant: "primary",
      emptyError: "Enter a name.",
      onConfirm: (value) => send(options.change(value), options.gone),
    });

  const tagActions = (name: string): Array<SidebarAction> => [
    {
      label: "Rename",
      run: () =>
        ask({
          title: "Rename Tag",
          placeholder: "Tag name",
          initialValue: name,
          confirmLabel: "Rename",
          change: (to) => ({ kind: "tag.rename", from: name, to }),
          gone: { kind: "tag", name },
        }),
    },
    {
      label: "Merge Into",
      run: () =>
        ask({
          title: `Merge "${name}" Into`,
          placeholder: "Tag name",
          confirmLabel: "Merge",
          change: (to) => ({ kind: "tag.merge", from: [name], to }),
          gone: { kind: "tag", name },
        }),
    },
    {
      label: "Add to Group",
      run: () =>
        ask({
          title: `Add "${name}" to Group`,
          placeholder: "Group name",
          confirmLabel: "Add",
          change: (group) => ({ kind: "group.add", tag: name, group }),
        }),
    },
    {
      label: "New Smart Folder",
      run: () =>
        ask({
          title: "New Smart Folder",
          placeholder: "Smart Folder name",
          initialValue: name,
          confirmLabel: "Create",
          change: (value) => ({
            kind: "view.create",
            name: value.slice(0, REMOTE_FOLDER_NAME_MAX),
            from: { kind: "tag", name },
          }),
        }),
    },
    {
      label: "Remove Tag",
      destructive: true,
      separated: true,
      /** The same question the Library window asks before it removes a tag. */
      run: () =>
        Dialog.confirm({
          title: "Remove Tag",
          description: `"${name}" will be removed from every save.`,
          confirmLabel: "Remove",
          onConfirm: () =>
            send({ kind: "tag.delete", name }, { kind: "tag", name }),
        }),
    },
  ];

  const groupActions = (name: string): Array<SidebarAction> => [
    {
      label: "Rename",
      run: () =>
        ask({
          title: "Rename Group",
          placeholder: "Group name",
          initialValue: name,
          confirmLabel: "Rename",
          change: (to) => ({ kind: "group.rename", from: name, to }),
        }),
    },
    {
      label: "Remove Group",
      destructive: true,
      /** A group goes without a question, as in the Library window: its tags stay. */
      run: () => sendNow({ kind: "group.delete", name }),
    },
  ];

  const shown = [...tags]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, SHOWN_TAGS);

  const open = (name: string) => {
    const scope: RemoteScope = { kind: "tag", name };
    return {
      open: sameScope(selected, scope),
      onOpen: () => onSelect(scope),
    };
  };

  return (
    <>
      <SidebarSection
        label="Tags"
        empty="No tags yet."
        rows={shown.map((tag) => (
          <SidebarRow
            key={tag.name}
            name={tag.name}
            count={tag.count}
            subject={`tag ${tag.name}`}
            actions={tagActions(tag.name)}
            {...open(tag.name)}
          />
        ))}
      >
        {tags.length > shown.length ? (
          <SidebarNote>
            Showing the {shown.length} most used of {tags.length} tags.
          </SidebarNote>
        ) : null}
      </SidebarSection>
      <SidebarSection
        label="Tag Groups"
        action={{
          label: "New Group",
          run: () =>
            ask({
              title: "New Group",
              placeholder: "Group name",
              confirmLabel: "Create",
              change: (name) => ({ kind: "group.create", name }),
            }),
        }}
        empty="No tag groups yet."
        rows={groups.flatMap((group) => [
          <SidebarRow
            key={group.name}
            name={group.name}
            count={group.tagNames.length}
            subject={`group ${group.name}`}
            actions={groupActions(group.name)}
          />,
          ...group.tagNames.map((tag) => (
            <SidebarRow
              key={`${group.name}/${tag}`}
              name={tag}
              count={tags.find((entry) => entry.name === tag)?.count ?? 0}
              depth={1}
              subject={`${tag} in ${group.name}`}
              actions={[
                {
                  label: "Remove from Group",
                  run: () =>
                    sendNow({ kind: "group.remove", tag, group: group.name }),
                },
              ]}
              {...open(tag)}
            />
          )),
        ])}
      >
        {error ? <SidebarError>{error}</SidebarError> : null}
      </SidebarSection>
    </>
  );
}
