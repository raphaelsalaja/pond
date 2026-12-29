import { IconDots } from "@pond/icons";
import { Button, Dialog, Menu } from "@pond/ui";
import type {
  RemoteLibraryApi,
  RemoteOrganizeInput,
  RemoteTag,
  RemoteTagGroup,
} from "@shared/remote-library-contracts";
import { useState } from "react";
import type { ReactNode } from "react";
import styles from "./styles.module.css";

/** The most tags the sidebar lists, most used first. */
const SHOWN_TAGS = 200;

interface TagManagerProps {
  api: RemoteLibraryApi;
  tags: ReadonlyArray<RemoteTag>;
  groups: ReadonlyArray<RemoteTagGroup>;
  /** Called after the server applied a change, to read the tags and Saves again. */
  onChanged: () => void | Promise<void>;
}

interface Action {
  label: string;
  destructive?: boolean;
  run: () => void;
}

function RowMenu({ name, actions }: { name: string; actions: Array<Action> }) {
  return (
    <Menu.Root>
      <Menu.Trigger
        icon
        size="sm"
        variant="ghost"
        aria-label={`Actions for ${name}`}
      >
        <IconDots />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner>
          <Menu.Popup>
            {actions.map((action) => (
              <Menu.Item
                key={action.label}
                variant={action.destructive ? "destructive" : undefined}
                onClick={action.run}
              >
                <Menu.ItemLabel>{action.label}</Menu.ItemLabel>
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Row({
  name,
  count,
  nested,
  children,
}: {
  name: string;
  count: number;
  nested?: boolean;
  children: ReactNode;
}) {
  return (
    <li className={styles.row} data-nested={nested || undefined}>
      <span className={styles.name}>{name}</span>
      <span className={styles.count}>{count}</span>
      {children}
    </li>
  );
}

/** Lists the server's tags and tag groups, and renames, merges, groups and removes them there. */
export function TagManager({ api, tags, groups, onChanged }: TagManagerProps) {
  const [error, setError] = useState<string | null>(null);

  /** A refusal is thrown, so the dialog stays open and shows the reason. */
  const send = async (input: RemoteOrganizeInput) => {
    const result = await api.organize(input);
    if (!result.ok) throw new Error(result.error);
    await onChanged();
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
  }) =>
    Dialog.prompt({
      title: options.title,
      placeholder: options.placeholder,
      initialValue: options.initialValue,
      confirmLabel: options.confirmLabel,
      confirmVariant: "primary",
      emptyError: "Enter a name.",
      onConfirm: (value) => send(options.change(value)),
    });

  const tagActions = (name: string): Array<Action> => [
    {
      label: "Rename",
      run: () =>
        ask({
          title: "Rename Tag",
          placeholder: "Tag name",
          initialValue: name,
          confirmLabel: "Rename",
          change: (to) => ({ kind: "tag.rename", from: name, to }),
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
      label: "Remove Tag",
      destructive: true,
      /** The same question the Library window asks before it removes a tag. */
      run: () =>
        Dialog.confirm({
          title: "Remove Tag",
          description: `"${name}" will be removed from every save.`,
          confirmLabel: "Remove",
          onConfirm: () => send({ kind: "tag.delete", name }),
        }),
    },
  ];

  const groupActions = (name: string): Array<Action> => [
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

  return (
    <>
      <nav className={styles.root} aria-label="Tags">
        <div className={styles.head}>
          <h2 className={styles.title}>Tags</h2>
        </div>
        {tags.length === 0 ? (
          <p className={styles.empty}>No tags yet.</p>
        ) : (
          <ul className={styles.list}>
            {shown.map((tag) => (
              <Row key={tag.name} name={tag.name} count={tag.count}>
                <RowMenu
                  name={`tag ${tag.name}`}
                  actions={tagActions(tag.name)}
                />
              </Row>
            ))}
          </ul>
        )}
        {tags.length > shown.length ? (
          <p className={styles.empty}>
            Showing the {shown.length} most used of {tags.length} tags.
          </p>
        ) : null}
      </nav>
      <nav className={styles.root} aria-label="Tag Groups">
        <div className={styles.head}>
          <h2 className={styles.title}>Tag Groups</h2>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              ask({
                title: "New Group",
                placeholder: "Group name",
                confirmLabel: "Create",
                change: (name) => ({ kind: "group.create", name }),
              })
            }
          >
            New Group
          </Button>
        </div>
        {groups.length === 0 ? (
          <p className={styles.empty}>No tag groups yet.</p>
        ) : (
          <ul className={styles.list}>
            {groups.flatMap((group) => [
              <Row
                key={group.name}
                name={group.name}
                count={group.tagNames.length}
              >
                <RowMenu
                  name={`group ${group.name}`}
                  actions={groupActions(group.name)}
                />
              </Row>,
              ...group.tagNames.map((tag) => (
                <Row
                  key={`${group.name}/${tag}`}
                  name={tag}
                  count={tags.find((entry) => entry.name === tag)?.count ?? 0}
                  nested
                >
                  <RowMenu
                    name={`${tag} in ${group.name}`}
                    actions={[
                      {
                        label: "Remove from Group",
                        run: () =>
                          sendNow({
                            kind: "group.remove",
                            tag,
                            group: group.name,
                          }),
                      },
                    ]}
                  />
                </Row>
              )),
            ])}
          </ul>
        )}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </nav>
    </>
  );
}
