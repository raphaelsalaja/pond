import { IconChevronRight } from "@pond/icons";
import type { Folder } from "@pond/schema/db";
import { Button, Menu } from "@pond/ui";
import type { FolderSummary } from "@shared/folder-contracts";
import { dequal } from "dequal/lite";
import log from "electron-log/renderer";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { FolderCustomizeDialog } from "@/features/library/components/folder-customize-dialog";
import { useLibrarySaveGap } from "@/features/library/components/layouts/save-gap";
import { copyFolderLink } from "@/features/library/lib/copy-links";
import {
  folderColorMenuItems,
  folderIconMenuItems,
} from "@/features/library/lib/folder-appearance-menu";
import { folderCoverUrl } from "@/features/library/lib/folder-cover";
import { buildMoveFolderItems } from "@/features/library/lib/move-folders-menu";
import {
  enterFolder,
  enterFolders,
} from "@/features/library/operations/enter-folder";
import { saveFolderPresentation } from "@/features/library/state/folder-presentation";
import { useFolders } from "@/features/library/state/folders";
import { Card, useDisplayPrefs, useItemInfo } from "@/features/saves";
import { ensureSaves, useSave } from "@/features/saves/pool";
import { ButtonLink } from "@/shared/components/button-link";
import {
  SpecContextMenu,
  SpecMenu,
} from "@/shared/components/spec-context-menu";
import { useResolvedTheme } from "@/shared/hooks/use-resolved-theme";
import { FolderIcon } from "@/shared/lib/folder-icons";
import type { FolderIconId } from "@/shared/lib/folder-icons";
import { formatNumber, formatPlural } from "@/shared/lib/format";
import { onSyncRefetch } from "@/shared/lib/sync-refetch";
import { usePrefs } from "@/shared/state/prefs";
import { useOrganizationTree } from "../../hooks/use-organization-tree";
import { openOrganizationRenameDialog } from "../../state/organization-rename-dialog";
import styles from "./styles.module.css";

const ITEMS = { one: "item", other: "items" };
const SAVES = { one: "save", other: "saves" };

function FolderCard({
  folder,
  summary,
  customCoverSaveId,
  presentation,
  organization,
  galleryFit,
}: {
  organization: Omit<ReturnType<typeof useOrganizationTree>, "root">;
  folder: Folder;
  summary: FolderSummary | undefined;
  customCoverSaveId: string | null;
  galleryFit: "fit" | "fill";
  presentation: {
    icon?: FolderIconId;
    sortKey: string;
    sortDir: "asc" | "desc";
    quickAccess?: boolean;
    includeSubfolders: boolean;
  };
}) {
  const [customizing, setCustomizing] = useState(false);
  const theme = useResolvedTheme();
  const previewIds = [
    customCoverSaveId,
    ...(summary?.previewSaveIds ?? []),
  ].filter(
    (id, index, ids): id is string => id !== null && ids.indexOf(id) === index,
  );
  const customCover = useSave(customCoverSaveId);
  const previewOffset = customCoverSaveId ? 1 : 0;
  const previewOne = useSave(previewIds[previewOffset]);
  const previewTwo = useSave(previewIds[previewOffset + 1]);
  const previewThree = useSave(previewIds[previewOffset + 2]);
  const previewFour = useSave(previewIds[previewOffset + 3]);
  const previews = [
    customCover,
    previewOne,
    previewTwo,
    previewThree,
    previewFour,
  ]
    .flatMap((save) => {
      if (!save) return [];
      const src = folderCoverUrl(save, 360, theme);
      return src ? [{ id: save.id, src }] : [];
    })
    .slice(0, 4);
  const display = useDisplayPrefs();
  const itemInfo = useItemInfo();
  const directSaveCount = summary?.directSaveCount ?? 0;
  const childFolderCount = summary?.childFolderCount ?? 0;
  const downloadingCount = summary?.downloadingCount ?? 0;
  const empty =
    summary !== undefined &&
    directSaveCount === 0 &&
    childFolderCount === 0 &&
    downloadingCount === 0;
  const metadata = !summary
    ? ""
    : empty
      ? formatPlural(0, ITEMS)
      : [
          directSaveCount > 0 ? formatPlural(directSaveCount, ITEMS) : null,
          downloadingCount > 0
            ? `${formatNumber(downloadingCount)} downloading`
            : null,
          childFolderCount > 0
            ? formatPlural(childFolderCount, {
                one: "subfolder",
                other: "subfolders",
              })
            : null,
        ]
          .filter(Boolean)
          .join(" · ");

  return (
    <li>
      <SpecContextMenu
        buildItems={() => [
          {
            label: "Open Folder",
            onClick: () => void enterFolder(folder.id),
          },
          {
            label: "Copy Folder Link",
            onClick: () => copyFolderLink(folder.id),
          },
          {
            type: "checkbox",
            label: "Quick Access",
            checked: presentation.quickAccess ?? false,
            onCheckedChange: (quickAccess) =>
              void saveFolderPresentation(folder.id, { quickAccess }),
          },
          {
            type: "submenu",
            label: "Icon",
            items: folderIconMenuItems({
              folderId: folder.id,
              icon: presentation.icon,
              glyphs: false,
            }),
          },
          {
            type: "submenu",
            label: "Color",
            items: folderColorMenuItems({ folder, glyphs: false }),
          },
          {
            type: "submenu",
            label: "Sort By",
            items: [
              ["savedAt", "Date Saved"],
              ["createdAt", "Date Added"],
              ["title", "Title"],
              ["type", "Type"],
              ["random", "Random"],
            ].map(([sortKey, label]) => ({
              type: "checkbox",
              label,
              checked: presentation.sortKey === sortKey,
              onCheckedChange: () =>
                void saveFolderPresentation(folder.id, { sortKey }),
            })),
          },
          {
            type: "checkbox",
            label: "Show Subfolder Contents",
            checked: presentation.includeSubfolders,
            onCheckedChange: (includeSubfolders) =>
              void saveFolderPresentation(folder.id, { includeSubfolders }),
          },
          {
            label: "Customize Folder",
            onClick: () => setCustomizing(true),
          },
        ]}
      >
        <Card.Select
          className={styles.trigger}
          {...organization.rowProps(folder.id, 0)}
          aria-label={
            metadata
              ? `Open ${folder.name}, ${metadata}`
              : `Open ${folder.name}`
          }
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              void enterFolder(folder.id);
            } else {
              organization.rowProps(folder.id, 0).onKeyDown(event);
            }
          }}
          onClick={(event) => {
            if (event.shiftKey || event.metaKey || event.ctrlKey) {
              organization.select(folder.id, event);
            } else {
              void enterFolder(folder.id);
            }
          }}
          onDoubleClick={() => void enterFolder(folder.id)}
        >
          <Card.Media>
            <span className={styles.cover}>
              {previews.length > 0 ? (
                previews.map((preview) => (
                  <span className={styles.preview} key={preview.id}>
                    <img src={preview.src} alt="" data-fit={galleryFit} />
                  </span>
                ))
              ) : (
                <span className={styles.fallback}>
                  <FolderIcon name={presentation.icon} />
                </span>
              )}
            </span>
          </Card.Media>
          <Card.Meta
            title={display.name ? folder.name : undefined}
            time={itemInfo.visible && metadata ? metadata : undefined}
          />
        </Card.Select>
      </SpecContextMenu>
      {customizing ? (
        <FolderCustomizeDialog
          folder={folder}
          folderIcon={presentation.icon}
          onClose={() => setCustomizing(false)}
        />
      ) : null}
    </li>
  );
}

export function FolderBrowser({
  parentId,
  contentCount,
  downloading = 0,
  pinned,
  onlyRelated = false,
  children: renderContent,
}: {
  parentId: string;
  contentCount: number;
  downloading?: number;
  pinned?: { count: number; collapsed: boolean; onToggle: () => void };
  /** A search found nothing by its words, and the Related section below has its own heading. */
  onlyRelated?: boolean;
  /** Receives the Contents header when it sits inside the grid, between pinned Saves and the rest. */
  children?: (divider: ReactNode) => ReactNode;
}) {
  const folders = useFolders();
  const [folderViews] = usePrefs("folderViews");
  const [viewer] = usePrefs("viewer");
  const gap = useLibrarySaveGap();
  const children = useMemo(
    () => folders.filter((folder) => folder.parentId === parentId),
    [folders, parentId],
  );
  const { root: treeRoot, ...organization } = useOrganizationTree(
    children,
    () => {},
  );
  const [summaries, setSummaries] = useState<Array<FolderSummary>>([]);
  if (children.length === 0 && summaries.length > 0) {
    setSummaries([]);
  }

  useEffect(() => {
    if (children.length === 0) {
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const next = await window.pond.query("folders.summaries", { parentId });
        if (!active) return;
        setSummaries((previous) => (dequal(previous, next) ? previous : next));
        const summaryById = new Map(
          next.map((summary) => [summary.id, summary]),
        );
        const coverIds = children.flatMap((folder) => {
          const custom = folderViews[folder.id]?.coverSaveId;
          const previews = summaryById.get(folder.id)?.previewSaveIds ?? [];
          return [custom, ...previews].flatMap((id) =>
            id === null || id === undefined ? [] : [id],
          );
        });
        await ensureSaves(coverIds);
      } catch (error) {
        log.warn("[pond] folder summaries failed", error);
      }
    };
    void load();
    const unsubscribe = onSyncRefetch({
      models: ["folder", "save_folder", "save"],
      delayMs: 150,
      run: load,
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [children, folderViews, parentId]);

  const summaryById = new Map(
    summaries.map((summary) => [summary.id, summary]),
  );
  const showContents =
    contentCount > 0 || downloading > 0 || (!pinned && !onlyRelated);
  const divided = pinned !== undefined && !pinned.collapsed && showContents;
  const contentsHeader = (
    <div className={styles.header}>
      <h2 id="contents-title">Contents ({formatNumber(contentCount)})</h2>
      {downloading > 0 ? (
        <span className={styles.downloading} role="status">
          {`Downloading ${formatPlural(downloading, SAVES)}`}
          <ButtonLink to="/downloads" size="xs" variant="text">
            Open Downloads
          </ButtonLink>
        </span>
      ) : null}
    </div>
  );
  const content = renderContent?.(
    divided ? <div className={styles.divider}>{contentsHeader}</div> : null,
  );

  return (
    <div className={styles.root}>
      {children.length > 0 ? (
        <section className={styles.section} aria-labelledby="subfolders-title">
          <div className={styles.header}>
            <h2 id="subfolders-title">Subfolders ({children.length})</h2>
          </div>
          {organization.selected.length ? (
            <fieldset
              className={styles.selection}
              aria-label="Selected folders"
            >
              <span>{organization.selected.length} folders selected</span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => enterFolders(organization.selected, true)}
              >
                Open Selected
              </Button>
              <SpecMenu
                search
                searchLabel="Search folders"
                buildItems={() => buildMoveFolderItems(organization.selected)}
              >
                <Menu.Trigger size="sm" variant="ghost">
                  Move
                </Menu.Trigger>
              </SpecMenu>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  openOrganizationRenameDialog("folders", organization.selected)
                }
              >
                Rename
              </Button>
            </fieldset>
          ) : null}
          <div
            ref={treeRoot}
            role="tree"
            aria-label="Subfolders"
            aria-multiselectable
          >
            <ul className={styles.grid} style={{ gap }}>
              {children.map((folder) => (
                <FolderCard
                  key={folder.id}
                  folder={folder}
                  organization={organization}
                  galleryFit={viewer.galleryFit}
                  summary={summaryById.get(folder.id)}
                  customCoverSaveId={
                    folderViews[folder.id]?.coverSaveId ?? null
                  }
                  presentation={{
                    icon: folderViews[folder.id]?.icon,
                    sortKey: folderViews[folder.id]?.sortKey ?? "savedAt",
                    sortDir: folderViews[folder.id]?.sortDir ?? "desc",
                    quickAccess: folderViews[folder.id]?.quickAccess,
                    includeSubfolders:
                      folderViews[folder.id]?.includeSubfolders ?? true,
                  }}
                />
              ))}
            </ul>
          </div>
        </section>
      ) : null}
      {content || downloading > 0 || pinned ? (
        <section
          className={styles.section}
          aria-labelledby={
            pinned ? "pinned-title contents-title" : "contents-title"
          }
        >
          {pinned ? (
            <div className={styles.header}>
              <h2 id="pinned-title">
                <Button
                  variant="bare"
                  size="xs"
                  className={styles.toggle}
                  aria-expanded={!pinned.collapsed}
                  onClick={pinned.onToggle}
                >
                  <IconChevronRight size={12} />
                  Pinned ({formatNumber(pinned.count)})
                </Button>
              </h2>
            </div>
          ) : null}
          {showContents && !divided ? contentsHeader : null}
          {content}
        </section>
      ) : null}
    </div>
  );
}
