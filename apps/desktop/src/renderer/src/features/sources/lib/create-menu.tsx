import { IconEye, IconFolderOpen, IconLink2, IconUserPlus } from "@pond/icons";
import type { Source } from "@pond/schema/db";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { watchSourceName } from "@shared/watch-source";
import type { ReactNode } from "react";
import { BrandTile } from "@/features/sources/components/sync-monitor-source-tile";
import { getSourceDef } from "@/features/sources/lib/registry";
import { linkFolderFlow } from "@/features/sources/state/link-folder-flow";
import { CONNECTABLE, WATCH_MENU_SOURCES } from "./create";

const t = messages("sources");

function sourceMenuIcon(source: Source): ReactNode {
  return <BrandTile source={source} size={16} />;
}

export function connectableSourceItems(
  onPick: (source: Source) => void,
): Array<MenuItemSpec> {
  return CONNECTABLE.map((source) => {
    const label = getSourceDef(source).label;
    return {
      id: `connect-${source}`,
      label,
      icon: sourceMenuIcon(source),
      keywords: `new source connect ${label}`,
      onClick: () => onPick(source),
    };
  });
}

export function watchableSourceItems(
  onPick: (source: Source) => void,
): Array<MenuItemSpec> {
  return WATCH_MENU_SOURCES.map((source) => {
    const label = watchSourceName(source);
    return {
      id: `watch-${source}`,
      label,
      icon: sourceMenuIcon(source),
      keywords: `new watch feed account ${label}`,
      onClick: () => onPick(source),
    };
  });
}

export function buildSourceNewMenuItems(handlers: {
  onConnect: (source: Source) => void;
  onWatch: (source: Source) => void;
  onFolder: () => void;
}): Array<MenuItemSpec> {
  return [
    {
      type: "submenu",
      id: "new-source",
      label: t("newSourceLabel"),
      icon: <IconUserPlus />,
      keywords: "connect account sync",
      layout: "grid",
      items: connectableSourceItems(handlers.onConnect),
    },
    {
      type: "submenu",
      id: "new-watch",
      label: t("newWatchLabel"),
      icon: <IconEye />,
      keywords: "public account follow",
      layout: "grid",
      items: watchableSourceItems(handlers.onWatch),
    },
    {
      id: "new-folder",
      label: t("newFolderLabel"),
      icon: <IconFolderOpen />,
      keywords: "watched folder auto import directory",
      onClick: handlers.onFolder,
    },
    {
      id: "new-folder-from-link",
      label: t("newFolderFromLinkLabel"),
      icon: <IconLink2 />,
      keywords:
        "icloud shared album google drive link phone screenshots photos sync",
      onClick: () => linkFolderFlow.open(),
    },
  ];
}
