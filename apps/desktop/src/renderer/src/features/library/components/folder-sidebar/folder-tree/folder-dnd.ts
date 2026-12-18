import { closestCenter, pointerWithin } from "@dnd-kit/core";
import type {
  Active,
  Announcements,
  CollisionDetection,
  Over,
  UniqueIdentifier,
} from "@dnd-kit/core";
import type { SortingStrategy } from "@dnd-kit/sortable";
import type { Folder } from "@pond/schema/db";
import { messages } from "@shared/i18n";
import type { RefObject } from "react";
import { FOLDER_ROOT_DROP_ID, folderDropKind } from "../folder-drop";
import type { FolderDropKind } from "../folder-drop";
import type { FolderDropState } from "../use-folder-drag-drop";

const t = messages("library");

/** The row under the pointer is the target, so drop zones match what it rests on. Keyboard drags have no pointer. */
export const folderCollisionDetection: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : closestCenter(args);
};

/** Rows hold still while dragging. Droppable rects ignore transforms, so shifted rows would drift from their drop zones. */
export const staticFolderSorting: SortingStrategy = () => null;

export function dndFolderDropOffset(
  active: Active,
  over: Over,
  pointerY?: number | null,
): number {
  if (pointerY !== null && pointerY !== undefined) {
    return pointerY - over.rect.top;
  }
  const activeRect =
    active.rect.current.translated ?? active.rect.current.initial;
  return activeRect
    ? activeRect.top + activeRect.height / 2 - over.rect.top
    : over.rect.height / 2;
}

export function dndFolderDropKind(
  active: Active,
  over: Over,
  pointerY?: number | null,
): FolderDropKind {
  return folderDropKind(
    dndFolderDropOffset(active, over, pointerY),
    over.rect.height,
  );
}

const MOVE_MESSAGES = {
  into: "folderDragMoveInsideMessage",
  before: "folderDragMoveBeforeMessage",
  after: "folderDragMoveAfterMessage",
} as const satisfies Record<FolderDropKind, string>;

const MOVED_MESSAGES = {
  into: "folderDragMovedInsideMessage",
  before: "folderDragMovedBeforeMessage",
  after: "folderDragMovedAfterMessage",
} as const satisfies Record<FolderDropKind, string>;

export function folderDndAnnouncements(
  folderRows: Array<Folder>,
  drop: RefObject<FolderDropState | null>,
): Announcements {
  const folderName = (id: UniqueIdentifier) =>
    folderRows.find((item) => item.id === id)?.name ??
    t("folderDragFallbackName");
  const announce = (target: FolderDropState, moved: boolean) => {
    if (target.id === FOLDER_ROOT_DROP_ID) {
      return t(
        moved ? "folderDragMovedToEndMessage" : "folderDragMoveToEndMessage",
      );
    }
    const keys = moved ? MOVED_MESSAGES : MOVE_MESSAGES;
    return t(keys[target.kind], { name: folderName(target.id) });
  };
  return {
    onDragStart: ({ active }) =>
      t("folderDragPickedUpMessage", { name: folderName(active.id) }),
    onDragOver: ({ over }) => {
      if (!over) return t("folderDragNoTargetMessage");
      if (!drop.current) return t("folderDragCannotMoveMessage");
      return announce(drop.current, false);
    },
    onDragEnd: ({ over }) => {
      if (!over || !drop.current) return t("folderDragDroppedMessage");
      return announce(drop.current, true);
    },
    onDragCancel: ({ active }) =>
      t("folderDragCanceledMessage", { name: folderName(active.id) }),
  };
}
