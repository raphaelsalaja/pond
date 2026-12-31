import {
  IconCheck,
  IconCircleXmark,
  IconDots,
  IconFaceSmile,
  IconFolderOpen,
  IconFolderPlus,
  IconMerge,
  IconNut,
  IconWindow,
} from "@pond/icons";
import { cssVars, Menu, Tooltip } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import type { QueryResult } from "@shared/query-contracts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LibraryCustomizeDialog } from "@/features/library/components/library-customize-dialog";
import {
  createLibrary,
  mergeLibrary,
  openLibrary,
  openLibraryInNewWindow,
  removeRecentLibrary,
  switchLibrary,
} from "@/features/library/lib/library-location";
import {
  SIDEBAR_WIDTH_MIN,
  useSidebarWidth,
} from "@/features/library/state/library-chrome";
import defaultAppIcon from "@/generated/app-icon-previews/aqua.png";
import { openSettings } from "@/shared/lib/open-settings";
import { FILE_MANAGER } from "@/shared/lib/platform";
import { useInterfaceZoom } from "@/shared/state/interface-zoom";
import styles from "./styles.module.css";

const t = messages("libraryMenus");

type RecentLibrary = QueryResult<"library.recent">[number];

/**
 * The open Library can't leave the list or open twice, and a missing folder has nothing
 * to show.
 */
function libraryRowItems(
  entry: RecentLibrary,
  onRemove: (path: string) => void,
): Array<MenuItemSpec> {
  return [
    {
      label: t("workspaceOpenInNewWindowLabel"),
      icon: <IconWindow />,
      hidden: entry.active || !entry.available,
      onClick: () => void openLibraryInNewWindow(entry.path),
    },
    {
      label: t("workspaceShowInFileManagerLabel", {
        fileManager: FILE_MANAGER,
      }),
      icon: <IconFolderOpen />,
      hidden: !entry.available,
      onClick: () =>
        void window.pond.query("library.recent.reveal", { path: entry.path }),
    },
    {
      label: t("workspaceRemoveFromListLabel"),
      icon: <IconCircleXmark />,
      hidden: entry.active,
      onClick: () => onRemove(entry.path),
    },
  ];
}

function LibraryRowActions({
  entry,
  onRemove,
}: {
  entry: RecentLibrary;
  onRemove: (path: string) => void;
}) {
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger
        icon
        className={styles.actions}
        aria-label={t("workspaceLibraryActionsLabel", { name: entry.name })}
      >
        <IconDots size={12} />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner
          side="inline-end"
          align="start"
          sideOffset={4}
          alignOffset={-6}
        >
          <Menu.Popup>
            <Menu.Items items={libraryRowItems(entry, onRemove)} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}

function LibraryMenuContent({
  libraries,
  onCustomize,
  onRemove,
}: {
  libraries: Array<RecentLibrary>;
  onCustomize: () => void;
  onRemove: (path: string) => void;
}) {
  return (
    <>
      <Menu.Group>
        <Menu.List className={styles.libraries}>
          {libraries.length > 0 ? (
            libraries.map((entry) => (
              <div className={styles.row} key={entry.path}>
                <Menu.Item
                  className={styles.library}
                  disabled={!entry.available}
                  closeOnClick={!entry.active}
                  aria-current={entry.active ? "true" : undefined}
                  onClick={() => {
                    if (entry.active) return;
                    void switchLibrary(entry.path);
                  }}
                >
                  <Menu.ItemIcon className={styles.identity}>
                    <img
                      className={styles.icon}
                      src={entry.icon ?? defaultAppIcon}
                      alt=""
                    />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel className={styles.label}>
                    {entry.name}
                  </Menu.ItemLabel>
                  {entry.active ? (
                    <Menu.SecondaryLabel
                      className={styles.label}
                      aria-label={t("workspaceCurrentLibraryLabel")}
                    >
                      <IconCheck size={12} />
                    </Menu.SecondaryLabel>
                  ) : null}
                </Menu.Item>
                <LibraryRowActions entry={entry} onRemove={onRemove} />
              </div>
            ))
          ) : (
            <Menu.Item disabled>
              <Menu.ItemLabel>
                {t("workspaceNoRecentLibrariesLabel")}
              </Menu.ItemLabel>
            </Menu.Item>
          )}
        </Menu.List>
      </Menu.Group>
      <Menu.Separator />
      <Menu.Group>
        <Menu.Item onClick={() => void createLibrary()}>
          <Menu.ItemIcon>
            <IconFolderPlus />
          </Menu.ItemIcon>
          <Menu.ItemLabel>{t("workspaceCreateLibraryLabel")}</Menu.ItemLabel>
        </Menu.Item>
        <Menu.Item onClick={() => void openLibrary()}>
          <Menu.ItemIcon>
            <IconFolderOpen />
          </Menu.ItemIcon>
          <Menu.ItemLabel>{t("workspaceOpenLibraryLabel")}</Menu.ItemLabel>
        </Menu.Item>
        <Menu.Item onClick={() => void mergeLibrary()}>
          <Menu.ItemIcon>
            <IconMerge />
          </Menu.ItemIcon>
          <Menu.ItemLabel>{t("workspaceMergeLibraryLabel")}</Menu.ItemLabel>
        </Menu.Item>
      </Menu.Group>
      <Menu.Separator />
      <Menu.Group>
        <Menu.Item onClick={onCustomize}>
          <Menu.ItemIcon>
            <IconFaceSmile />
          </Menu.ItemIcon>
          <Menu.ItemLabel>{t("workspaceCustomizeLibraryLabel")}</Menu.ItemLabel>
        </Menu.Item>
        <Menu.Item onClick={() => openSettings("library")}>
          <Menu.ItemIcon>
            <IconNut />
          </Menu.ItemIcon>
          <Menu.ItemLabel>{t("workspaceLibrarySettingsLabel")}</Menu.ItemLabel>
        </Menu.Item>
      </Menu.Group>
    </>
  );
}

export function WorkspaceMenu() {
  const [open, setOpen] = useState(false);
  /** The menu zooms with the page and the sidebar doesn't, so match the sidebar as it looks on screen. */
  const sidebarWidth = Math.max(
    SIDEBAR_WIDTH_MIN,
    Math.round(useSidebarWidth() / useInterfaceZoom()),
  );
  const { data: info } = useQuery({
    queryKey: ["library-info"],
    queryFn: () => window.pond.query("library.info", {}),
  });
  const { data: recent = [], refetch } = useQuery({
    queryKey: ["recent-libraries"],
    queryFn: () => window.pond.query("library.recent", {}),
  });
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const name = info?.name || "Pond";

  return (
    <>
      <Menu.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void refetch();
        }}
      >
        <Tooltip label={name} side="right">
          <Menu.Trigger
            icon
            variant="ghost"
            rounding="rounded"
            aria-label={name}
          >
            <span className={styles.mark} aria-hidden>
              <img
                className={styles.icon}
                src={info?.icon ?? defaultAppIcon}
                alt=""
              />
            </span>
          </Menu.Trigger>
        </Tooltip>
        <Menu.Portal>
          <Menu.Positioner align="start" side="right">
            <Menu.Popup
              className={styles.switcher}
              style={cssVars({ "--menu-width": `${sidebarWidth - 30}px` })}
            >
              <LibraryMenuContent
                libraries={recent}
                onCustomize={() => setCustomizeOpen(true)}
                onRemove={(path) =>
                  void removeRecentLibrary(path).then(() => refetch())
                }
              />
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {customizeOpen && info ? (
        <LibraryCustomizeDialog
          library={info}
          onClose={() => setCustomizeOpen(false)}
        />
      ) : null}
    </>
  );
}
