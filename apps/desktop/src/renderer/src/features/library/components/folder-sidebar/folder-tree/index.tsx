import { DndContext, DragOverlay } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext } from "@dnd-kit/sortable";
import { IconPlus, IconSortArrows } from "@pond/icons";
import type { Folder } from "@pond/schema/db";
import { Button, Sidebar } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useReducedMotionConfig } from "motion/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { enterFolders } from "@/features/library/operations/enter-folder";
import {
  SidebarSectionMenu,
  useRevealSidebarSection,
} from "@/features/settings";
import {
  SIDEBAR_SORTABLE_SCREEN_READER_INSTRUCTIONS,
  SORTABLE_DROP_ANIMATION,
} from "@/shared/lib/dnd-kit";
import { formatNumber } from "@/shared/lib/format";
import { usePrefs } from "@/shared/state/prefs";
import { useOrganizationTree } from "../../../hooks/use-organization-tree";
import { useSidebarCounts } from "../../../hooks/use-sidebar-counts";
import { folders, useEditingFolderId } from "../../../state/folders";
import type { LibraryNav } from "../../../state/library-chrome";
import { useIncludeSubfolders } from "../../../state/view-store";
import { folderIdsForExport } from "../../folder-context-menu";
import { FolderCustomizeDialog } from "../../folder-customize-dialog";
import { FolderToolsDialog } from "../../folder-tools";
import { FOLDER_ROOT_DROP_ID } from "../folder-drop";
import type { FolderListSort } from "../tree";
import { FolderTreeRow } from "../tree-row";
import { useFolderDragDrop } from "../use-folder-drag-drop";
import {
  useFolderTreeState,
  useRevealFolderDrop,
} from "../use-folder-tree-state";
import { FolderDragPreview } from "./drag-preview";
import { folderCollisionDetection, staticFolderSorting } from "./folder-dnd";
import { QuickAccess } from "./quick-access";
import { quickAccessRows } from "./quick-access/order";
import { FolderRootDrop } from "./root-drop";
import { useFolderRowMotion } from "./use-folder-row-motion";
import { useFolderTreeActions } from "./use-folder-tree-actions";
import { useFolderTreeDrag } from "./use-folder-tree-drag";
import { useFolderRowSlot, useVirtualWindow } from "./use-virtual-window";
import styles from "./styles.module.css";

const t = messages("library");

interface FolderTreeProps {
  destination: LibraryNav | null;
  folderRows: Array<Folder>;
}

const FOLDER_SORT_OPTIONS: Array<{
  value: FolderListSort;
  label: string;
}> = [
  { value: "manual", label: t("folderSortCustomLabel") },
  { value: "createdAt", label: t("folderSortDateAddedLabel") },
  { value: "title", label: t("folderSortTitleLabel") },
];

function folderGroupMenuItems(
  sort: FolderListSort,
  onSort: (sort: FolderListSort) => void,
): Array<MenuItemSpec> {
  return [
    {
      type: "submenu",
      label: t("folderSortByLabel"),
      icon: <IconSortArrows />,
      items: FOLDER_SORT_OPTIONS.map((option) => ({
        type: "checkbox",
        label: option.label,
        checked: sort === option.value,
        onCheckedChange: () => onSort(option.value),
      })),
    },
  ];
}

export function FolderTree({ destination, folderRows }: FolderTreeProps) {
  const editingFolderId = useEditingFolderId();
  const [foldersOpen, setFoldersOpen] = useState(true);
  const [folderViews] = usePrefs("folderViews");
  const [sidebar] = usePrefs("sidebar");
  const includeSubfolders = useIncludeSubfolders();
  const {
    folderTool,
    setFolderTool,
    customizingFolderId,
    setCustomizingFolderId,
    creatingFolder,
    createFolder,
    selectionItems,
  } = useFolderTreeActions({
    folderRows,
    includeSubfolders,
    onCreateStart: () => setFoldersOpen(true),
  });
  const counts = useSidebarCounts();
  const tree = useFolderTreeState(folderRows);
  const reduceMotion = useReducedMotionConfig();
  function openSelectedFolders(ids: Array<string>) {
    enterFolders(ids, includeSubfolders);
  }
  /** Keyboard navigation walks this list instead of the DOM, so it reaches unmounted rows. */
  const orderedFolderIds = useMemo(
    () => tree.nested.map(({ folder }) => folder.id),
    [tree.nested],
  );
  const indexOfRow = useMemo(() => {
    const indexById = new Map<string, number>();
    for (const [index, { folder }] of tree.nested.entries()) {
      indexById.set(folder.id, index);
    }
    return (id: string) => indexById.get(id);
  }, [tree.nested]);
  const folderById = useMemo(
    () => new Map(folderRows.map((folder) => [folder.id, folder])),
    [folderRows],
  );
  const { root: treeRoot, ...organization } = useOrganizationTree(
    folderRows,
    openSelectedFolders,
    destination,
    orderedFolderIds,
  );
  const drag = useFolderDragDrop({
    selectedIds: organization.selected,
    folderRows,
    revealFolder: tree.revealFolder,
  });
  useRevealFolderDrop(drag.folderDrop, tree.revealFolder);
  const treeDrag = useFolderTreeDrag({
    drag,
    folderRows,
    visibleRows: tree.nested.map(({ folder }) => folder),
  });
  const activeFolderId = treeDrag.activeFolderId;
  const activeFolder = activeFolderId
    ? folderById.get(activeFolderId)
    : undefined;
  const activeFolderDepth = activeFolderId
    ? tree.nested[indexOfRow(activeFolderId) ?? -1]?.depth
    : undefined;
  const activeFolderPresentation = activeFolder
    ? folderViews[activeFolder.id]
    : undefined;
  const activeFolderHasChildren = activeFolder
    ? tree.parentIds.has(activeFolder.id)
    : false;
  const activeFolderCount = activeFolder
    ? (counts.folders[activeFolder.id] ?? 0)
    : 0;

  /**
   * The inline editor mounts on the folder row, so a collapsed ancestor
   * has to open before that row can be named.
   */
  const [openedForEditing, setOpenedForEditing] = useState<string | null>(null);
  if (editingFolderId !== openedForEditing) {
    setOpenedForEditing(editingFolderId);
    if (editingFolderId) {
      setFoldersOpen(true);
    }
  }
  const revealFolder = tree.revealFolder;
  useEffect(() => {
    if (!editingFolderId) {
      return;
    }
    const parentId = folders
      .snapshot()
      .find((folder) => folder.id === editingFolderId)?.parentId;
    if (parentId) {
      revealFolder(parentId);
    }
  }, [editingFolderId, revealFolder]);
  useRevealSidebarSection("folders", editingFolderId !== null);

  const customizingFolder = customizingFolderId
    ? folderById.get(customizingFolderId)
    : undefined;
  const quickFolders = useMemo(
    () => quickAccessRows(folderRows, folderViews),
    [folderRows, folderViews],
  );
  const parentsWithChildFolders = useMemo(() => {
    const set = new Set<string | null>();
    for (const row of folderRows)
      if (tree.parentIds.has(row.id)) set.add(row.parentId);
    return set;
  }, [folderRows, tree.parentIds]);

  /** Memoized rows skip closure props, so closures read this render's state through refs. */
  const latest = useRef({
    folderRows,
    selected: organization.selected,
    selectionItems,
    toggleAllFolders: tree.toggleAllFolders,
  });
  const toggleAll = tree.toggleAllFolders;
  useLayoutEffect(() => {
    latest.current = {
      folderRows,
      selected: organization.selected,
      selectionItems,
      toggleAllFolders: toggleAll,
    };
  });
  const selectionMenu = useCallback(
    () => latest.current.selectionItems(latest.current.selected),
    [],
  );
  const toggleAllFolders = useCallback(
    () => latest.current.toggleAllFolders(),
    [],
  );

  const quickIdsKey = useMemo(
    () => quickFolders.map((entry) => entry.id).join("\n"),
    [quickFolders],
  );
  /** Keyed on the joined ids so the array keeps its identity while the Quick Access set is unchanged. */
  const quickAccessFolderIds = useMemo(
    () => (quickIdsKey ? quickIdsKey.split("\n") : []),
    [quickIdsKey],
  );

  /** The cursor and dragged rows stay mounted so focus and drops can land outside the viewport. */
  const totalRows = tree.nested.length;
  const virtualFocusIds = useMemo(
    () =>
      [organization.cursor, activeFolderId].filter(
        (id): id is string => id !== null && id !== undefined,
      ),
    [organization.cursor, activeFolderId],
  );
  const rowSlot = useFolderRowSlot();
  const virtualWindow = useVirtualWindow(
    treeRoot,
    totalRows,
    virtualFocusIds,
    indexOfRow,
    rowSlot,
  );
  const { captureToggle, exitLayerRef, rowWindow, spacerRef } =
    useFolderRowMotion({
      collapsed: tree.collapsed,
      folderRows,
      rootRef: treeRoot,
      rowSlot,
      rowWindow: virtualWindow,
      rows: tree.nested,
    });

  function toggleFolder(id: string, instant = false): void {
    if (!instant) captureToggle(id);
    tree.toggleFolder(id);
  }

  return (
    <>
      <QuickAccess
        folderRows={folderRows}
        quickFolders={quickFolders}
        folderViews={folderViews}
        folderCounts={counts.folders}
        folderDownloading={counts.foldersDownloading}
        badgeStyle={sidebar.badgeStyle}
        includeSubfolders={includeSubfolders}
        destination={destination}
      />
      {sidebar.sections.folders ? (
        <Sidebar.CollapsibleGroup
          className={styles.group}
          open={foldersOpen}
          onOpenChange={setFoldersOpen}
        >
          <SidebarSectionMenu
            section="folders"
            buildItems={() => folderGroupMenuItems(tree.sort, tree.setSort)}
          >
            <Sidebar.GroupHeader>
              <Sidebar.CollapsibleGroupLabel>
                {t("foldersLabel")}
              </Sidebar.CollapsibleGroupLabel>
              {organization.selected.length > 1 ? (
                <Sidebar.Count aria-live="polite">
                  {t("folderSelectedCount", {
                    number: formatNumber(organization.selected.length),
                  })}
                </Sidebar.Count>
              ) : null}
              <Button
                icon
                size="sm"
                variant="ghost"
                aria-label={t("folderNewLabel")}
                disabled={creatingFolder}
                onClick={() => void createFolder()}
              >
                <IconPlus />
              </Button>
            </Sidebar.GroupHeader>
          </SidebarSectionMenu>
          <DndContext
            accessibility={{
              screenReaderInstructions:
                SIDEBAR_SORTABLE_SCREEN_READER_INSTRUCTIONS,
              announcements: treeDrag.announcements,
            }}
            collisionDetection={folderCollisionDetection}
            modifiers={[restrictToVerticalAxis]}
            sensors={treeDrag.sensors}
            {...treeDrag.handlers}
          >
            <SortableContext
              items={orderedFolderIds}
              strategy={staticFolderSorting}
            >
              <Sidebar.CollapsibleGroupContent
                ref={treeRoot}
                role="tree"
                aria-label={t("foldersLabel")}
                aria-multiselectable
                inert={!foldersOpen}
                aria-hidden={!foldersOpen}
                data-folder-drag={activeFolderId || undefined}
                onPointerDownCapture={treeDrag.trackPointer}
                className={styles.panel}
              >
                <div
                  ref={spacerRef}
                  role="none"
                  // oxlint-disable-next-line jsx-a11y/role-supports-aria-props -- aria-hidden is a global attribute; the spacer only sizes the virtual list
                  aria-hidden
                  data-eased-height
                  className={styles.spacer}
                  style={{
                    height: totalRows * rowSlot,
                  }}
                />
                <div
                  role="none"
                  className={styles.window}
                  style={{
                    transform: `translateY(${rowWindow.first * rowSlot}px)`,
                  }}
                >
                  {tree.nested
                    .slice(rowWindow.first, rowWindow.last)
                    .map(({ folder, depth }) => {
                      const viewing =
                        destination?.kind === "folder" &&
                        destination.id === folder.id;
                      const presentation = folderViews[folder.id];
                      const includeThisFolder = viewing
                        ? includeSubfolders
                        : (presentation?.includeSubfolders ?? true);
                      return (
                        <FolderTreeRow
                          key={folder.id}
                          rowProps={organization.rowProps(
                            folder.id,
                            depth,
                            tree.parentIds.has(folder.id)
                              ? !tree.collapsed.has(folder.id)
                              : undefined,
                            () => toggleFolder(folder.id, true),
                          )}
                          selectionItems={
                            organization.selected.includes(folder.id) &&
                            organization.selected.length > 1
                              ? selectionMenu
                              : undefined
                          }
                          collapsed={tree.collapsed.has(folder.id)}
                          count={counts.folders[folder.id] ?? 0}
                          downloading={
                            counts.foldersDownloading[folder.id] ?? 0
                          }
                          badgeStyle={sidebar.badgeStyle}
                          creating={creatingFolder}
                          depth={depth}
                          editing={editingFolderId === folder.id}
                          exportIds={(include) =>
                            folderIdsForExport(
                              folder.id,
                              latest.current.folderRows,
                              include,
                            )
                          }
                          folder={folder}
                          folderDrop={drag.folderDrop}
                          folderIcon={presentation?.icon}
                          folderSortKey={presentation?.sortKey ?? "savedAt"}
                          hasChildren={tree.parentIds.has(folder.id)}
                          includeSubfolders={includeThisFolder}
                          quickAccess={presentation?.quickAccess ?? false}
                          quickAccessFolderIds={quickAccessFolderIds}
                          sameLevelHasChildren={parentsWithChildFolders.has(
                            folder.parentId,
                          )}
                          viewing={viewing}
                          dragHandlers={drag.handlersFor(folder)}
                          dragging={
                            activeFolderId === folder.id ||
                            treeDrag.movingFolderId === folder.id
                          }
                          coverSaveId={presentation?.coverSaveId}
                          onCreateFolder={(parentId) =>
                            void createFolder(parentId)
                          }
                          onCustomize={() => setCustomizingFolderId(folder.id)}
                          onFinishEditing={() =>
                            folders.finishEditing(folder.id)
                          }
                          onOpenTool={setFolderTool}
                          onStartEditing={(id) => folders.startEditing(id)}
                          onToggleAll={toggleAllFolders}
                          onToggleFolder={() => toggleFolder(folder.id)}
                          doubleClickBehavior={sidebar.doubleClickBehavior}
                          onToggleSameLevel={(expanded) =>
                            tree.toggleSameLevel(folder.parentId, expanded)
                          }
                        />
                      );
                    })}
                </div>
                <div
                  ref={exitLayerRef}
                  aria-hidden
                  className={styles["exit-layer"]}
                />
              </Sidebar.CollapsibleGroupContent>
            </SortableContext>
            {foldersOpen && folderRows.length === 0 ? (
              <Sidebar.Item
                disabled={creatingFolder}
                onClick={() => void createFolder()}
              >
                <Sidebar.Icon>
                  <IconPlus />
                </Sidebar.Icon>
                <Sidebar.ItemLabel>{t("folderNewLabel")}</Sidebar.ItemLabel>
              </Sidebar.Item>
            ) : null}
            <FolderRootDrop
              target={drag.folderDrop?.id === FOLDER_ROOT_DROP_ID}
            />
            {createPortal(
              <DragOverlay
                dropAnimation={
                  reduceMotion ||
                  treeDrag.keyboardDrag ||
                  treeDrag.movingFolderId
                    ? null
                    : SORTABLE_DROP_ANIMATION
                }
                modifiers={[restrictToVerticalAxis]}
              >
                {activeFolder ? (
                  <FolderDragPreview
                    folder={activeFolder}
                    presentation={activeFolderPresentation}
                    status={
                      organization.selected.includes(activeFolder.id) &&
                      organization.selected.length > 1
                        ? t("folderDragCount", {
                            count: organization.selected.length,
                            number: formatNumber(organization.selected.length),
                          })
                        : undefined
                    }
                    active={
                      destination?.kind === "folder" &&
                      destination.id === activeFolder.id
                    }
                    badgeStyle={sidebar.badgeStyle}
                    count={
                      activeFolderCount > 0 &&
                      (tree.collapsed.has(activeFolder.id) ||
                        !activeFolderHasChildren)
                        ? activeFolderCount
                        : undefined
                    }
                    depth={activeFolderDepth}
                  />
                ) : null}
              </DragOverlay>,
              document.body,
            )}
          </DndContext>
        </Sidebar.CollapsibleGroup>
      ) : null}
      {folderTool ? (
        <FolderToolsDialog
          tool={folderTool}
          key={`${folderTool.kind}:${folderTool.id}`}
          onClose={() => setFolderTool(null)}
        />
      ) : null}
      {customizingFolder ? (
        <FolderCustomizeDialog
          key={customizingFolder.id}
          folder={customizingFolder}
          folderIcon={folderViews[customizingFolder.id]?.icon}
          onClose={() => setCustomizingFolderId(null)}
        />
      ) : null}
    </>
  );
}
