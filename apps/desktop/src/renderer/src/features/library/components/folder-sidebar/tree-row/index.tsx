import { useDndContext } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { IconCaretRight } from "@pond/icons";
import type { Folder, SidebarBadgeStyle } from "@pond/schema/db";
import { Button, cssVars } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useReducedMotionConfig } from "motion/react";
import { memo } from "react";
import { FolderContextMenu } from "@/features/library/components/folder-context-menu";
import type { FolderTool } from "@/features/library/components/folder-tools";
import { enterFolder } from "@/features/library/operations/enter-folder";
import { folders } from "@/features/library/state/folders";
import { folderColorCss } from "@/shared/lib/folder-icons";
import type { FolderIconId } from "@/shared/lib/folder-icons";
import { formatNumber } from "@/shared/lib/format";
import { FolderCover } from "../cover";
import { buildFolderRowMenuItems } from "../folder-row-menu";
import { FolderNameEditor } from "../name-editor";
import { Row } from "../sidebar-row";
import type {
  FolderDropState,
  useFolderDragDrop,
} from "../use-folder-drag-drop";
import styles from "./styles.module.css";

const t = messages("library");

type FolderDragHandlers = ReturnType<
  ReturnType<typeof useFolderDragDrop>["handlersFor"]
>;

interface FolderTreeRowProps {
  rowProps?: Omit<React.ComponentPropsWithoutRef<typeof Row>, "label">;
  selectionItems?: () => Array<MenuItemSpec>;
  badgeStyle: SidebarBadgeStyle;
  collapsed: boolean;
  count: number;
  downloading: number;
  coverSaveId?: string | null;
  creating: boolean;
  depth: number;
  doubleClickBehavior: "open" | "expand-collapse";
  editing: boolean;
  /** Resolved when the menu opens, since walking descendants per row on every render is O(N). */
  exportIds: (includeSubfolders: boolean) => Array<string>;
  folder: Folder;
  folderDrop: FolderDropState | null;
  folderIcon?: FolderIconId;
  folderSortKey: string;
  hasChildren: boolean;
  includeSubfolders: boolean;
  dragging: boolean;
  quickAccess: boolean;
  quickAccessFolderIds: Array<string>;
  sameLevelHasChildren: boolean;
  viewing: boolean;
  dragHandlers: FolderDragHandlers;
  onCreateFolder: (parentId?: string) => void;
  onCustomize: () => void;
  onFinishEditing: () => void;
  onOpenTool: (tool: FolderTool) => void;
  onStartEditing: (id: string) => void;
  onToggleAll: () => void;
  onToggleFolder: () => void;
  onToggleSameLevel: (expanded: boolean) => void;
}

function FolderTreeRowInner(props: FolderTreeRowProps) {
  const { folder } = props;
  const reduceMotion = useReducedMotionConfig();
  const { activatorEvent } = useDndContext();
  const keyboardDrag = activatorEvent?.type.startsWith("key") ?? false;
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id: folder.id, disabled: props.editing });
  const colorCss = folderColorCss(folder.color);
  const showsBadge = props.collapsed || !props.hasChildren;
  const count = props.count > 0 && showsBadge ? props.count : undefined;
  const saveDropCount =
    props.folderDrop?.id === folder.id ? props.folderDrop.saveCount : undefined;
  const saveDropLabel = saveDropCount
    ? t("folderDropAddSavesStatus", {
        count: saveDropCount,
        number: formatNumber(saveDropCount),
      })
    : undefined;
  const icon = (
    <span
      className={styles.artwork}
      style={colorCss ? { color: colorCss } : undefined}
    >
      <FolderCover
        icon={props.folderIcon}
        coverSaveId={props.coverSaveId}
        state={
          props.hasChildren ? (props.collapsed ? "closed" : "open") : undefined
        }
      />
    </span>
  );
  return (
    <FolderContextMenu
      buildItems={() =>
        props.selectionItems?.() ??
        buildFolderRowMenuItems({
          collapsed: props.collapsed,
          creating: props.creating,
          exportIds: props.exportIds(props.includeSubfolders),
          folder,
          folderIcon: props.folderIcon,
          folderSortKey: props.folderSortKey,
          hasChildren: props.hasChildren,
          includeSubfolders: props.includeSubfolders,
          quickAccess: props.quickAccess,
          quickAccessFolderIds: props.quickAccessFolderIds,
          sameLevelHasChildren: props.sameLevelHasChildren,
          viewing: props.viewing,
          onCreateFolder: props.onCreateFolder,
          onCustomize: props.onCustomize,
          onOpenTool: props.onOpenTool,
          onStartEditing: props.onStartEditing,
          onToggleAll: props.onToggleAll,
          onToggleFolder: props.onToggleFolder,
          onToggleSameLevel: props.onToggleSameLevel,
        })
      }
    >
      <div
        className={styles.trigger}
        data-hover-row={props.editing ? undefined : ""}
        data-folder-sortable={folder.id}
        data-has-children={props.hasChildren || undefined}
        data-drop={
          props.folderDrop?.id === folder.id ? props.folderDrop.kind : undefined
        }
        data-dragging={props.dragging || undefined}
        ref={setNodeRef}
        style={{
          ...cssVars({ "--folder-depth": props.depth }),
          transform: CSS.Transform.toString(transform),
          transition: reduceMotion || keyboardDrag ? "none" : transition,
        }}
      >
        {props.hasChildren ? (
          <Button
            icon
            size="xs"
            variant="ghost"
            className={styles.disclosure}
            aria-label={t(
              props.collapsed ? "folderExpandLabel" : "folderCollapseLabel",
              { name: folder.name },
            )}
            aria-expanded={!props.collapsed}
            data-expanded={!props.collapsed || undefined}
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggleFolder();
              event.currentTarget.parentElement
                ?.querySelector<HTMLElement>('[role="treeitem"]')
                ?.focus();
            }}
          >
            <IconCaretRight size={10} className={styles.caret} aria-hidden />
          </Button>
        ) : null}
        {props.editing ? (
          <FolderNameEditor
            name={folder.name}
            icon={icon}
            onSave={async (name) => {
              const result = await window.pond.query("folders.rename", {
                id: folder.id,
                name,
              });
              if (!result.ok) throw new Error("Couldn't rename folder");
              await folders.refresh();
            }}
            onFinish={props.onFinishEditing}
          />
        ) : (
          <Row
            {...attributes}
            label={folder.name}
            className={styles.row}
            icon={icon}
            depth={props.depth}
            count={count}
            downloading={showsBadge ? props.downloading : 0}
            badgeStyle={props.badgeStyle}
            status={saveDropLabel}
            active={props.viewing}
            ref={setActivatorNodeRef}
            onDoubleClick={(event) => {
              if (
                props.doubleClickBehavior !== "expand-collapse" ||
                !props.hasChildren
              ) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              props.onToggleFolder();
            }}
            onClick={() => {
              enterFolder(folder.id);
            }}
            {...props.rowProps}
            {...props.dragHandlers}
            {...listeners}
            onKeyDown={(event) => {
              listeners?.onKeyDown?.(event);
              if (!keyboardDrag && !event.defaultPrevented) {
                props.rowProps?.onKeyDown?.(event);
              }
            }}
          />
        )}
      </div>
    </FolderContextMenu>
  );
}

/**
 * Skips closure props, so every callback the tree passes must be id-based or read its state through a ref.
 * @see FolderTree
 */
function areFolderRowsEqual(
  a: FolderTreeRowProps,
  b: FolderTreeRowProps,
): boolean {
  const af = a.folder;
  const bf = b.folder;
  if (
    af.id !== bf.id ||
    af.name !== bf.name ||
    af.parentId !== bf.parentId ||
    af.color !== bf.color ||
    a.depth !== b.depth ||
    a.collapsed !== b.collapsed ||
    a.count !== b.count ||
    a.downloading !== b.downloading ||
    a.badgeStyle !== b.badgeStyle ||
    a.doubleClickBehavior !== b.doubleClickBehavior ||
    a.creating !== b.creating ||
    a.editing !== b.editing ||
    a.hasChildren !== b.hasChildren ||
    a.sameLevelHasChildren !== b.sameLevelHasChildren ||
    a.viewing !== b.viewing ||
    a.dragging !== b.dragging ||
    a.quickAccess !== b.quickAccess ||
    a.includeSubfolders !== b.includeSubfolders ||
    a.coverSaveId !== b.coverSaveId ||
    a.folderIcon !== b.folderIcon ||
    a.folderSortKey !== b.folderSortKey ||
    a.quickAccessFolderIds !== b.quickAccessFolderIds ||
    a.selectionItems !== b.selectionItems
  ) {
    return false;
  }
  if (
    (a.folderDrop?.id ?? null) !== (b.folderDrop?.id ?? null) ||
    a.folderDrop?.kind !== b.folderDrop?.kind ||
    a.folderDrop?.saveCount !== b.folderDrop?.saveCount
  ) {
    return false;
  }
  const rpA = a.rowProps;
  const rpB = b.rowProps;
  return (
    rpA?.["aria-label"] === rpB?.["aria-label"] &&
    rpA?.["aria-level"] === rpB?.["aria-level"] &&
    rpA?.["aria-setsize"] === rpB?.["aria-setsize"] &&
    rpA?.["aria-posinset"] === rpB?.["aria-posinset"] &&
    rpA?.["aria-expanded"] === rpB?.["aria-expanded"] &&
    rpA?.["aria-selected"] === rpB?.["aria-selected"] &&
    rpA?.tabIndex === rpB?.tabIndex
  );
}

export const FolderTreeRow = memo(FolderTreeRowInner, areFolderRowsEqual);
