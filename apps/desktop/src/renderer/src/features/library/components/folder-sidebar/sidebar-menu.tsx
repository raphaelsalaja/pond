import {
  IconEye,
  IconFolder,
  IconFolderSearch,
  IconLayers,
  IconSidebarEdit,
} from "@pond/icons";
import {
  isLockedSidebarDestination,
  SIDEBAR_DESTINATIONS,
  SIDEBAR_SECTIONS,
} from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { Sidebar } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useState } from "react";
import type { ReactElement } from "react";
import {
  newFolder,
  newSmartFolder,
} from "@/features/library/components/new-menu/actions";
import { libraryMenuItems } from "@/features/library/components/new-menu/spec";
import {
  SIDEBAR_DESTINATION_LABELS,
  SIDEBAR_SECTION_LABELS,
  SidebarCustomizationDialog,
} from "@/features/settings";
import {
  SpecContextMenu,
  SpecMoreMenu,
} from "@/shared/components/spec-context-menu";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { usePrefs } from "@/shared/state/prefs";

const t = messages("libraryMenus");

type SidebarPrefs = Prefs["sidebar"];

export function sidebarMenuItems({
  sidebar,
  patch,
  customize,
}: {
  sidebar: SidebarPrefs;
  patch: (next: Partial<SidebarPrefs>) => void;
  customize: () => void;
}): Array<MenuItemSpec> {
  const hidden = SIDEBAR_DESTINATIONS.filter(
    (destination) =>
      !isLockedSidebarDestination(destination) &&
      !sidebar.destinations[destination],
  );
  const show = (destinations: ReadonlyArray<(typeof hidden)[number]>) =>
    patch({
      destinations: {
        ...sidebar.destinations,
        ...Object.fromEntries(destinations.map((item) => [item, true])),
      },
    });

  return [
    {
      label: t("customizeSidebarLabel"),
      icon: <IconSidebarEdit />,
      onClick: customize,
    },
    { type: "separator" },
    {
      type: "submenu",
      label: t("sidebarSectionsLabel"),
      icon: <IconLayers />,
      items: SIDEBAR_SECTIONS.map((section) => ({
        type: "checkbox",
        indicator: "check",
        label: SIDEBAR_SECTION_LABELS[section],
        checked: sidebar.sections[section],
        onCheckedChange: (checked) =>
          patch({ sections: { ...sidebar.sections, [section]: checked } }),
      })),
    },
    {
      type: "submenu",
      label: t("sidebarShowHiddenLabel"),
      icon: <IconEye />,
      disabled: hidden.length === 0,
      items: [
        ...hidden.map((destination): MenuItemSpec => ({
          label: SIDEBAR_DESTINATION_LABELS[destination],
          onClick: () => show([destination]),
        })),
        ...(hidden.length > 1
          ? [
              { type: "separator" as const },
              { label: t("sidebarShowAllLabel"), onClick: () => show(hidden) },
            ]
          : []),
      ],
    },
    { type: "separator" },
    {
      label: t("newFolderLabel"),
      icon: <IconFolder />,
      shortcut: shortcutGlyphs("library.new-folder"),
      onClick: () => void newFolder(),
    },
    {
      label: t("newSmartFolderLabel"),
      icon: <IconFolderSearch />,
      onClick: newSmartFolder,
    },
  ];
}

function useSidebarMenu() {
  const [sidebar, patch] = usePrefs("sidebar");
  const [customizing, setCustomizing] = useState(false);

  return {
    buildItems: () =>
      sidebarMenuItems({
        sidebar,
        patch: (next) => void patch(next),
        customize: () => setCustomizing(true),
      }),
    dialog: (
      <SidebarCustomizationDialog
        open={customizing}
        onOpenChange={setCustomizing}
      />
    ),
  };
}

/** Rows and section headers open their own menus first; this catches the space around them. */
export function SidebarMenu({ children }: { children: ReactElement }) {
  const { buildItems, dialog } = useSidebarMenu();

  return (
    <>
      <SpecContextMenu buildItems={buildItems}>{children}</SpecContextMenu>
      {dialog}
    </>
  );
}

/** The ⋯ button puts Library maintenance and the sidebar menu in reach without a right-click. */
export function LibraryHeader() {
  const { buildItems, dialog } = useSidebarMenu();

  return (
    <>
      <Sidebar.GroupHeader>
        <Sidebar.GroupLabel>{t("sidebarLibraryLabel")}</Sidebar.GroupLabel>
        <SpecMoreMenu
          label={t("sidebarMoreLibraryActionsLabel")}
          buildItems={() => [
            ...libraryMenuItems(),
            { type: "separator" },
            ...buildItems(),
          ]}
        />
      </Sidebar.GroupHeader>
      {dialog}
    </>
  );
}
