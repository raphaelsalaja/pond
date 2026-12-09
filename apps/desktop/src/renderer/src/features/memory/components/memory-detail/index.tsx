import {
  IconCircleCheck,
  IconClock,
  IconDots,
  IconMerge,
  IconTrash,
  IconUndo,
  IconXmark,
} from "@pond/icons";
import { Button, ContentRow, Dialog, Menu, Pane, Tooltip } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import type {
  MemoryCorrectionInput,
  MemoryView,
  MemoryViewUnit,
} from "@shared/memory-view";
import { useId, useState } from "react";
import {
  isRetiredMemory,
  memoryActorLabel,
  memoryKindLabel,
  memoryLabel,
  memoryStatus,
  scopeLabel,
} from "@/features/memory/lib/memory-map";
import { InspectorTextField } from "@/shared/components/inspector-text-field";
import type { InspectorDrafts } from "@/shared/components/inspector-text-field";
import { getAppHistory } from "@/shared/lib/app-router";
import styles from "./styles.module.css";

interface MemoryDetailProps {
  unit: MemoryViewUnit;
  view: MemoryView;
  onCorrect: (correction: MemoryCorrectionInput) => Promise<void>;
  onSelect: (id: string) => void;
  onClose: () => void;
}

const STATUS_COPY = {
  active: null,
  confirmed: "You confirmed this memory.",
  stale: "Marked stale. Recall and fish chats leave it out.",
  merged: "Merged into another memory. Recall and fish chats leave it out.",
  forgotten:
    "Forgotten. Its file stays so a fish never learns it again; nothing reads it.",
} as const;

function titled(unit: MemoryViewUnit | undefined): string | undefined {
  return unit ? memoryLabel(unit) : undefined;
}

function dateLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** One memory: its text, where it came from, and every correction, each written to its file. */
export function MemoryDetail({
  unit,
  view,
  onCorrect,
  onSelect,
  onClose,
}: MemoryDetailProps) {
  const [drafts] = useState<InspectorDrafts>(() => new Map());
  const savesId = useId();
  const chatsId = useId();
  const linksId = useId();
  const status = memoryStatus(unit);
  const retired = isRetiredMemory(unit);
  const titleOf = (id: string) =>
    titled(view.units.find((other) => other.id === id)) ?? "A deleted memory";
  const live = new Map(view.saves.map((save) => [save.id, save]));
  const chats = new Map(view.chats.map((chat) => [chat.id, chat]));
  /** An entity merges into another entity, a memory into another memory. */
  const mergeTargets = view.units.filter(
    (other) =>
      other.id !== unit.id &&
      !isRetiredMemory(other) &&
      (other.kind === "entity") === (unit.kind === "entity"),
  );
  const mentions =
    unit.kind === "entity"
      ? view.units.filter(
          (other) =>
            other.entities.includes(unit.id) && !isRetiredMemory(other),
        )
      : [];

  const actions: Array<MenuItemSpec> = retired
    ? [
        {
          label: "Restore",
          icon: <IconUndo />,
          onClick: () => void onCorrect({ action: "restore", id: unit.id }),
        },
      ]
    : [
        {
          label: "Confirm",
          icon: <IconCircleCheck />,
          disabled: status === "confirmed",
          onClick: () => void onCorrect({ action: "confirm", id: unit.id }),
        },
        {
          label: "Mark Stale",
          icon: <IconClock />,
          onClick: () => void onCorrect({ action: "stale", id: unit.id }),
        },
        {
          type: "submenu",
          label: "Merge Into",
          icon: <IconMerge />,
          disabled: !mergeTargets.length,
          items: mergeTargets.map((target) => ({
            label: memoryLabel(target),
            onClick: () =>
              void onCorrect({ action: "merge", id: target.id, from: unit.id }),
          })),
        },
        { type: "separator" },
        {
          label: "Forget",
          icon: <IconTrash />,
          variant: "destructive",
          onClick: () =>
            Dialog.confirm({
              title: "Forget This Memory",
              description:
                "Fish and agents stop reading it, and fish won't learn it again. Its file stays in your Library's memory folder.",
              confirmLabel: "Forget",
              confirmVariant: "destructive",
              onConfirm: () => onCorrect({ action: "forget", id: unit.id }),
            }),
        },
      ];

  const unlink = (
    link: "save" | "chat" | "contradicts" | "entity",
    target: string,
  ) => void onCorrect({ action: "unlink", id: unit.id, link, target });

  return (
    <aside className={styles.detail} aria-label="Memory Details">
      <Pane.Header className={styles.header} title={memoryLabel(unit)}>
        <Menu.Root>
          <Tooltip label="Memory Actions" side="bottom">
            <Menu.Trigger
              icon
              size="sm"
              variant="ghost"
              aria-label="Memory Actions"
            >
              <IconDots />
            </Menu.Trigger>
          </Tooltip>
          <Menu.Portal>
            <Menu.Positioner side="bottom" align="end">
              <Menu.Popup>
                <Menu.Items items={actions} />
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <Button
          icon
          size="sm"
          variant="ghost"
          aria-label="Close Details"
          onClick={onClose}
        >
          <IconXmark />
        </Button>
      </Pane.Header>
      <Pane.Body className={styles.body} data-scroll-fade="vertical">
        <p className={styles.meta}>
          {memoryKindLabel(unit)} · {scopeLabel(unit.scope)} ·{" "}
          {memoryActorLabel(unit.actor)}, {dateLabel(unit.recordedAt)}
        </p>
        {STATUS_COPY[status] ? (
          <p className={styles.status}>{STATUS_COPY[status]}</p>
        ) : null}
        <InspectorTextField
          className={styles.text}
          drafts={drafts}
          cacheKey={`${unit.id}:${unit.recordedAt}`}
          label="Memory"
          value={unit.body}
          multiline
          variant="raised"
          padding="compact"
          maxLength={20_000}
          commit={async (value) => {
            if (value.trim() && value.trim() !== unit.body.trim()) {
              await onCorrect({ action: "edit", id: unit.id, body: value });
            }
          }}
        />
        <p className={styles.path}>memory/{unit.path}</p>

        <section className={styles.section} aria-labelledby={savesId}>
          <h3 id={savesId} className={styles["section-title"]}>
            Saves
          </h3>
          {unit.saves.length ? (
            <ul className={styles.links}>
              {unit.saves.map((id) => {
                const save = live.get(id);
                return (
                  <li key={id}>
                    <ContentRow.Root className={styles.link}>
                      {save ? (
                        <ContentRow.Trigger
                          className={styles["link-trigger"]}
                          onClick={() => getAppHistory()?.push(`/save/${id}`)}
                        >
                          <ContentRow.Content>
                            <ContentRow.Title className={styles["link-title"]}>
                              {save.title || save.url || "Untitled Save"}
                            </ContentRow.Title>
                          </ContentRow.Content>
                        </ContentRow.Trigger>
                      ) : (
                        <ContentRow.Content className={styles["link-trigger"]}>
                          <ContentRow.Description>
                            A deleted Save
                          </ContentRow.Description>
                        </ContentRow.Content>
                      )}
                      <UnlinkButton
                        label="Unlink Save"
                        onClick={() => unlink("save", id)}
                      />
                    </ContentRow.Root>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.none}>It doesn&apos;t cite any Saves.</p>
          )}
        </section>

        <section className={styles.section} aria-labelledby={chatsId}>
          <h3 id={chatsId} className={styles["section-title"]}>
            Chats
          </h3>
          {unit.chats.length ? (
            <ul className={styles.links}>
              {unit.chats.map((id) => (
                <li key={id}>
                  <ContentRow.Root className={styles.link}>
                    <ContentRow.Content className={styles["link-trigger"]}>
                      <ContentRow.Title className={styles["link-title"]}>
                        {chats.get(id)?.title ?? "A deleted chat"}
                      </ContentRow.Title>
                    </ContentRow.Content>
                    <UnlinkButton
                      label="Unlink Chat"
                      onClick={() => unlink("chat", id)}
                    />
                  </ContentRow.Root>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.none}>It doesn&apos;t come from a chat.</p>
          )}
        </section>

        {unit.kind === "entity" ? (
          <p className={styles.meta}>
            {unit.aliases.length
              ? `Also called ${unit.aliases.join(", ")}.`
              : null}{" "}
            {mentions.length === 1
              ? "1 memory is about it."
              : `${mentions.length} memories are about it.`}
          </p>
        ) : null}

        {unit.contradicts.length ||
        unit.entities.length ||
        unit.supersedes ||
        unit.mergedInto ? (
          <section className={styles.section} aria-labelledby={linksId}>
            <h3 id={linksId} className={styles["section-title"]}>
              Related Memories
            </h3>
            <ul className={styles.links}>
              {unit.mergedInto ? (
                <RelatedLink
                  label="Merged into"
                  title={titleOf(unit.mergedInto)}
                  onOpen={() => unit.mergedInto && onSelect(unit.mergedInto)}
                />
              ) : null}
              {unit.supersedes ? (
                <RelatedLink
                  label="Replaces"
                  title={titleOf(unit.supersedes)}
                  onOpen={() => unit.supersedes && onSelect(unit.supersedes)}
                />
              ) : null}
              {unit.entities.map((id) => {
                const entity = view.units.find((other) => other.id === id);
                return (
                  <RelatedLink
                    key={id}
                    label={entity ? memoryKindLabel(entity) : "Entity"}
                    title={titleOf(id)}
                    onOpen={() => onSelect(id)}
                    onUnlink={() => unlink("entity", id)}
                  />
                );
              })}
              {unit.contradicts.map((id) => (
                <RelatedLink
                  key={id}
                  label="Disagrees with"
                  title={titleOf(id)}
                  onOpen={() => onSelect(id)}
                  onUnlink={() => unlink("contradicts", id)}
                />
              ))}
            </ul>
          </section>
        ) : null}
      </Pane.Body>
    </aside>
  );
}

function UnlinkButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Tooltip label={label}>
      <ContentRow.Action aria-label={label} onClick={onClick}>
        <IconXmark />
      </ContentRow.Action>
    </Tooltip>
  );
}

function RelatedLink({
  label,
  title,
  onOpen,
  onUnlink,
}: {
  label: string;
  title: string;
  onOpen: () => void;
  onUnlink?: () => void;
}) {
  return (
    <li>
      <ContentRow.Root className={styles.link}>
        <ContentRow.Trigger className={styles["link-trigger"]} onClick={onOpen}>
          <ContentRow.Content>
            <ContentRow.Description>{label}</ContentRow.Description>
            <ContentRow.Title className={styles["link-title"]}>
              {title}
            </ContentRow.Title>
          </ContentRow.Content>
        </ContentRow.Trigger>
        {onUnlink ? <UnlinkButton label="Unlink" onClick={onUnlink} /> : null}
      </ContentRow.Root>
    </li>
  );
}
