import { normalizeLabelName, tagKey } from "@pond/schema/label-name";
import { Dialog } from "@pond/ui";
import { REMOTE_TAG_NAME_ERROR } from "@shared/remote-library-contracts";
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

/** Said when the server answers that it changed nothing: the name was the same once stored, or the tag is gone. */
const NOTHING_CHANGED =
  "Nothing changed on the server. The tag may have that name already, or it was renamed or removed elsewhere.";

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
  /** What the server did when it differs from what was typed, such as a name it stored with characters removed. */
  const [note, setNote] = useState<string | null>(null);

  /** A refusal is thrown, so the dialog stays open and shows the reason. */
  const send = async (input: RemoteOrganizeInput, gone?: RemoteScope) => {
    setNote(null);
    const result = await api.organize(input);
    if (!result.ok) throw new Error(result.error);
    await onChanged(gone);
    /** The lists were read again first, so a tag that is gone no longer shows behind the message. */
    if (input.kind.startsWith("tag.") && result.affected === 0) {
      throw new Error(NOTHING_CHANGED);
    }
  };

  /**
   * Merging rewrites every Save with the tag and removes the tag, and this window can't undo it,
   * so it asks first and says how many Saves change.
   */
  const confirmMerge = (from: RemoteTag, to: string) =>
    Dialog.confirm({
      title: `Merge "${from.name}" Into "${to}"`,
      description: `${from.count} ${
        from.count === 1 ? "Save changes" : "Saves change"
      } from "${from.name}" to "${to}", and "${from.name}" is removed. This can't be undone from this window.`,
      confirmLabel: "Merge",
      confirmVariant: "destructive",
      onConfirm: () =>
        send(
          { kind: "tag.merge", from: [from.name], to },
          { kind: "tag", name: from.name },
        ),
    });

  /** Renames a tag. A name another tag has would merge the two, so that is asked as a merge. */
  const rename = async (tag: RemoteTag, typed: string) => {
    const stored = normalizeLabelName(typed);
    if (!stored) throw new Error(REMOTE_TAG_NAME_ERROR);
    const other = tags.find(
      (entry) =>
        entry.name !== tag.name && tagKey(entry.name) === tagKey(stored),
    );
    if (other) {
      confirmMerge(tag, other.name);
      return;
    }
    await send(
      { kind: "tag.rename", from: tag.name, to: stored },
      { kind: "tag", name: tag.name },
    );
    if (stored !== typed.trim()) {
      setNote(
        `Renamed to "${stored}". Tag names keep letters, numbers, spaces and / : . -`,
      );
    }
  };

  /** Makes a tag no Save has yet. The server stores the name stripped, so that is said when it differs. */
  const create = async (typed: string) => {
    const stored = normalizeLabelName(typed);
    if (!stored) throw new Error(REMOTE_TAG_NAME_ERROR);
    await send({ kind: "tag.create", name: stored });
    if (stored !== typed.trim()) {
      setNote(
        `Created "${stored}". Tag names keep letters, numbers, spaces and / : . -`,
      );
    }
  };

  /**
   * Turning a tag into a group takes it off every Save, and this window can't put it back,
   * so it asks first and says how many Saves lose it.
   */
  const confirmToGroup = (tag: RemoteTag) =>
    Dialog.confirm({
      title: `Convert "${tag.name}" to a Group`,
      description:
        tag.count === 0
          ? `A tag group named "${tag.name}" is made, and the tag is removed. No Save has it.`
          : `A tag group named "${tag.name}" is made, and the tag is removed from ${
              tag.count === 1 ? "1 Save" : `${tag.count} Saves`
            }. This can't be undone from this window.`,
      confirmLabel: "Convert",
      confirmVariant: "destructive",
      onConfirm: () =>
        send(
          { kind: "tag.toGroup", name: tag.name },
          { kind: "tag", name: tag.name },
        ),
    });

  /** Merging groups removes one of them, and this window can't split them again, so it asks first. */
  const confirmGroupMerge = (from: RemoteTagGroup, to: string) =>
    Dialog.confirm({
      title: `Merge "${from.name}" Into "${to}"`,
      description:
        from.tagNames.length === 0
          ? `The group "${from.name}" has no tags and is removed.`
          : `${
              from.tagNames.length === 1
                ? "1 tag moves"
                : `${from.tagNames.length} tags move`
            } to "${to}", and the group "${from.name}" is removed. The tags stay on their Saves. This can't be undone from this window.`,
      confirmLabel: "Merge",
      confirmVariant: "destructive",
      onConfirm: () => send({ kind: "group.merge", from: from.name, to }),
    });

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

  const tagActions = (tag: RemoteTag): Array<SidebarAction> => {
    const { name } = tag;
    /** Only tags that exist are offered: the server would rename this tag to any other name sent. */
    const others = tags
      .filter((entry) => entry.name !== name)
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
    return [
      {
        label: "Rename",
        run: () =>
          Dialog.prompt({
            title: "Rename Tag",
            placeholder: "Tag name",
            initialValue: name,
            confirmLabel: "Rename",
            confirmVariant: "primary",
            emptyError: "Enter a name.",
            onConfirm: (typed) => rename(tag, typed),
          }),
      },
      ...(others.length > 0
        ? [
            {
              label: "Merge Into",
              choices: others.map((to) => ({
                label: to,
                run: () => confirmMerge(tag, to),
              })),
            },
          ]
        : []),
      {
        label: "Add to Group",
        /** The groups that don't hold the tag yet, then a way to make one. */
        choices: [
          ...groups.flatMap((group) =>
            group.tagNames.includes(name)
              ? []
              : [
                  {
                    label: group.name,
                    run: () =>
                      sendNow({
                        kind: "group.add",
                        tag: name,
                        group: group.name,
                      }),
                  },
                ],
          ),
          {
            label: "New Group",
            run: () => {
              /** The group this dialog made when adding the tag was then refused, so a retry adds to it and doesn't make it again. */
              let made: string | null = null;
              return Dialog.prompt({
                title: `Add "${name}" to a New Group`,
                placeholder: "Group name",
                confirmLabel: "Create",
                confirmVariant: "primary",
                emptyError: "Enter a name.",
                onConfirm: async (group) => {
                  const wanted = group.trim().toLowerCase();
                  if (made !== wanted) {
                    await send({ kind: "group.create", name: group });
                    made = wanted;
                  }
                  await send({ kind: "group.add", tag: name, group });
                },
              });
            },
          },
        ],
      },
      { label: "Convert to Group", run: () => confirmToGroup(tag) },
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
              name: value,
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
  };

  const groupActions = (group: RemoteTagGroup): Array<SidebarAction> => {
    const { name } = group;
    const others = groups.filter((entry) => entry.name !== name);
    return [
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
      ...(others.length > 0
        ? [
            {
              label: "Merge Into",
              choices: others.map((to) => ({
                label: to.name,
                run: () => confirmGroupMerge(group, to.name),
              })),
            },
          ]
        : []),
      {
        label: "Remove Group",
        destructive: true,
        /** A group goes without a question, as in the Library window: its tags stay. */
        run: () => sendNow({ kind: "group.delete", name }),
      },
    ];
  };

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
        action={{
          label: "New Tag",
          run: () =>
            Dialog.prompt({
              title: "New Tag",
              placeholder: "Tag name",
              confirmLabel: "Create",
              confirmVariant: "primary",
              emptyError: "Enter a name.",
              onConfirm: create,
            }),
        }}
        empty="No tags yet."
        rows={shown.map((tag) => (
          <SidebarRow
            key={tag.name}
            name={tag.name}
            count={tag.count}
            subject={`tag ${tag.name}`}
            actions={tagActions(tag)}
            {...open(tag.name)}
          />
        ))}
      >
        {note ? <SidebarNote>{note}</SidebarNote> : null}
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
            actions={groupActions(group)}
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
