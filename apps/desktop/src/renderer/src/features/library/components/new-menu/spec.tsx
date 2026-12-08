import {
  IconArchiveDownload,
  IconBulletList,
  IconCheckboxChecked,
  IconClipboardArrowIn,
  IconCopy,
  IconDownload,
  IconDuplicate,
  IconEye,
  IconFile,
  IconFileAlert,
  IconFileSettings,
  IconFolder,
  IconFolderImport,
  IconFolderOpen,
  IconFolderRefresh,
  IconFolderSearch,
  IconFolderTree,
  IconGlobe,
  IconImage,
  IconImageSparkle,
  IconLibrary,
  IconLink2,
  IconNotepad,
  IconRefresh,
  IconRename,
  IconReportFile,
  IconScan,
  IconSettingsWrench,
  IconShieldCheck,
  IconTag,
  IconUserPlus,
  IconWindow,
} from "@pond/icons";
import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { BLANK_DOCUMENTS } from "@shared/blank-documents";
import type {
  BlankDocumentIcons,
  BlankDocumentKind,
} from "@shared/blank-documents";
import { downloadDialog } from "@/features/downloads";
import { newMenuDialog } from "@/features/library/state/new-menu-dialog";
import {
  connectableSourceItems,
  pickWatchedFolder,
  watchableSourceItems,
} from "@/features/sources";
import { openSettings } from "@/shared/lib/open-settings";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { openFolderTemplateDialog } from "../../state/folder-template-dialog";
import {
  createBlankDocument,
  createNote,
  exportDebugReport,
  findDuplicates,
  importBookmarks,
  importClipboard,
  importDataExport,
  importEagle,
  importEaglePackage,
  importLegacyLibrary,
  importMymind,
  importZotero,
  importPageAssets,
  importPaths,
  importPondPackage,
  newFolder,
  newSmartFolder,
  newSource,
  newTag,
  rescanLibrary,
  reviewOrganization,
  runNewAction,
  verifyIntegrity,
} from "./actions";

const DOCUMENT_LOGO_STYLE = { width: 22, height: 22 } as const;

/**
 * With `folderId`, the menu acts on that Folder: new folders and imported files land in it, and
 * items that only act on the whole Library (smart and watched folders, tags, migrations, Sources,
 * Library maintenance) are left out.
 */
export function buildNewMenuItems(
  installedDocuments: ReadonlyArray<BlankDocumentKind> = [],
  documentIcons: BlankDocumentIcons = {},
  folderId?: string,
): Array<MenuItemSpec> {
  const installed = new Set(installedDocuments);
  const inFolder = folderId !== undefined;
  const libraryOnly = (items: Array<MenuItemSpec>): Array<MenuItemSpec> =>
    inFolder ? [] : items;
  /** The keys act on the whole Library, so a Folder's menu doesn't show them. */
  const libraryShortcut = (id: Parameters<typeof shortcutGlyphs>[0]) =>
    inFolder ? undefined : shortcutGlyphs(id);
  const documents: Array<MenuItemSpec> = [
    {
      id: "note",
      label: "New Note",
      icon: <IconNotepad />,
      keywords: "text document write markdown",
      shortcut: shortcutGlyphs("library.new-note"),
      onClick: () => void runNewAction(createNote),
    },
    ...BLANK_DOCUMENTS.filter((item) => installed.has(item.kind)).map(
      (item) => ({
        id: item.kind,
        label: item.label,
        icon: documentIcons[item.kind] ? (
          <img
            src={documentIcons[item.kind]}
            alt=""
            style={DOCUMENT_LOGO_STYLE}
          />
        ) : (
          <IconFile />
        ),
        keywords: `${item.label} document blank template`,
        onClick: () => void runNewAction(() => createBlankDocument(item.kind)),
      }),
    ),
  ];

  return [
    {
      type: "submenu",
      id: "new",
      label: "New",
      icon: <IconFolder />,
      keywords: "create folder tag document",
      items: [
        {
          id: "folder",
          label: "New Folder",
          icon: <IconFolder />,
          keywords: "organize directory",
          shortcut: libraryShortcut("library.new-folder"),
          onClick: () => {
            void newFolder(folderId);
          },
        },
        {
          id: "folder-template",
          label: "New Folder from Template",
          icon: <IconFolderTree />,
          keywords: "organize template preset structure",
          onClick: () =>
            openFolderTemplateDialog({
              mode: "apply",
              parentId: folderId ?? null,
            }),
        },
        ...libraryOnly([
          {
            id: "smart-folder",
            label: "New Smart Folder",
            icon: <IconFolderSearch />,
            keywords: "filter rules saved view",
            onClick: () => newSmartFolder(),
          },
          {
            id: "watched-folder",
            label: "New Watched Folder",
            icon: <IconFolderRefresh />,
            keywords: "auto import directory local files copy",
            onClick: () => void runNewAction(pickWatchedFolder),
          },
          {
            id: "tag",
            label: "New Tag",
            icon: <IconTag />,
            keywords: "label organize",
            shortcut: shortcutGlyphs("library.new-tag"),
            onClick: () => newTag("tag"),
          },
          {
            id: "tag-group",
            label: "New Tag Group",
            icon: <IconWindow />,
            keywords: "labels organize",
            shortcut: shortcutGlyphs("library.new-tag-group"),
            onClick: () => newTag("tag-group"),
          },
        ]),
        ...documents,
      ],
    },
    {
      type: "submenu",
      id: "import",
      label: "Import",
      icon: <IconDownload />,
      keywords: "files folders links clipboard bookmarks packages library",
      items: [
        {
          id: "files",
          label: "Import Files",
          icon: <IconFile />,
          keywords: "from image video audio pdf font document text file media",
          shortcut: libraryShortcut("library.import-files"),
          onClick: () =>
            void runNewAction(() => importPaths("files", folderId)),
        },
        {
          id: "folders",
          label: "Import Folders",
          icon: <IconFolderOpen />,
          keywords: "from directory media",
          shortcut: libraryShortcut("library.import-folders"),
          onClick: () =>
            void runNewAction(() => importPaths("folders", folderId)),
        },
        {
          id: "links",
          label: "Import from Links",
          icon: <IconLink2 />,
          keywords: "url website bookmark save",
          shortcut: libraryShortcut("library.import-links"),
          onClick: () => newMenuDialog.open({ kind: "links", folderId }),
        },
        ...libraryOnly([
          {
            id: "download",
            label: "Download Video or Audio",
            icon: <IconArchiveDownload />,
            keywords: "youtube yt-dlp clip trim mp3 m4a transcript playlist",
            shortcut: shortcutGlyphs("library.download"),
            onClick: () => downloadDialog.open(),
          },
        ]),
        {
          id: "clipboard",
          label: "Import from Clipboard",
          icon: <IconClipboardArrowIn />,
          keywords: "paste image files",
          onClick: () => void runNewAction(() => importClipboard(folderId)),
        },
        ...libraryOnly([
          {
            id: "bookmarks",
            label: "Import Bookmarks",
            icon: <IconGlobe />,
            keywords: "netscape chrome safari html bookmark file",
            onClick: () => void runNewAction(importBookmarks),
          },
          {
            id: "mymind",
            label: "Import mymind",
            icon: <IconFolderImport />,
            keywords: "mymind cards csv export migrate",
            onClick: () => void runNewAction(importMymind),
          },
          {
            id: "zotero",
            label: "Import Zotero",
            icon: <IconFolderImport />,
            keywords: "zotero papers research pdf citations references library",
            onClick: () => void runNewAction(importZotero),
          },
          {
            id: "data-export",
            label: "Import Data Export",
            icon: <IconFolderImport />,
            keywords:
              "archive takeout zip twitter x instagram tiktok youtube reddit likes migrate",
            onClick: () => void runNewAction(importDataExport),
          },
          {
            id: "page-assets",
            label: "Import Page Assets",
            icon: <IconImageSparkle />,
            keywords: "extract images website scrape batch",
            onClick: () => {
              Dialog.prompt({
                title: "Import Page Assets",
                description:
                  "Pond saves the images and files from the page you enter.",
                confirmLabel: "Import",
                placeholder: "https://",
                emptyError: "Enter a page link to import.",
                onConfirm: (url) =>
                  void runNewAction(() => importPageAssets(url)),
              });
            },
          },
          {
            id: "eagle-package",
            label: "Import Eagle Package",
            icon: <IconArchiveDownload />,
            keywords: "eagle archive package migrate",
            onClick: () => void runNewAction(importEaglePackage),
          },
          {
            id: "pond-package",
            label: "Import Pond Package",
            icon: <IconArchiveDownload />,
            keywords: "archive package migrate",
            onClick: () => void runNewAction(importPondPackage),
          },
          {
            id: "eagle",
            label: "Import Eagle Library",
            icon: <IconDownload />,
            keywords: "migrate archive package",
            onClick: () => void runNewAction(importEagle),
          },
          {
            type: "submenu",
            id: "legacy-library",
            label: "Import Legacy Library",
            icon: <IconFolderImport />,
            keywords: "artstation huaban pixave inboard migrate export",
            items: (["ArtStation", "Huaban", "Pixave", "Inboard"] as const).map(
              (source) => ({
                id: `legacy-${source.toLowerCase()}`,
                label: `Import ${source} Export`,
                icon: <IconFolderImport />,
                onClick: () =>
                  void runNewAction(() => importLegacyLibrary(source)),
              }),
            ),
          },
        ]),
      ],
    },
    ...libraryOnly([
      {
        type: "submenu",
        id: "sources",
        label: "Sources",
        icon: <IconUserPlus />,
        keywords: "connect watch accounts",
        items: [
          {
            type: "submenu",
            id: "connect",
            label: "New Source",
            icon: <IconUserPlus />,
            keywords: "new account sync auto import connect",
            layout: "grid",
            items: connectableSourceItems((source) =>
              newSource("connect", source),
            ),
          },
          {
            type: "submenu",
            id: "watch",
            label: "New Watch",
            icon: <IconEye />,
            keywords: "new source public auto import someone watch",
            layout: "grid",
            items: watchableSourceItems((source) => newSource("watch", source)),
          },
        ],
      },
      {
        type: "submenu",
        id: "library",
        label: "Library",
        icon: <IconLibrary />,
        keywords: "duplicates rescan verify repair diagnostics",
        items: libraryMenuItems(),
      },
    ]),
  ];
}

/** Library-wide maintenance, shared by the New menu and the sidebar's Library header. */
export function libraryMenuItems(): Array<MenuItemSpec> {
  return [
    {
      type: "submenu",
      id: "find-duplicates",
      label: "Find Duplicates",
      icon: <IconDuplicate />,
      keywords: "scan similar exact",
      items: [
        {
          id: "duplicates-all",
          label: "Scan All",
          icon: <IconScan />,
          keywords: "library",
          onClick: () => findDuplicates("all"),
        },
        {
          id: "duplicates-list",
          label: "Current List",
          icon: <IconBulletList />,
          keywords: "folder view filter",
          onClick: () => findDuplicates("list"),
        },
        {
          id: "duplicates-selected",
          label: "Selected",
          icon: <IconCheckboxChecked />,
          keywords: "selection",
          onClick: () => findDuplicates("selected"),
        },
      ],
    },
    {
      type: "submenu",
      id: "review-organization",
      label: "Review Organization",
      icon: <IconFolderSearch />,
      keywords: "cluster classify labels folders related",
      items: [
        {
          id: "organization-all",
          label: "All Saves",
          icon: <IconLibrary />,
          onClick: () => reviewOrganization("all"),
        },
        {
          id: "organization-list",
          label: "Current List",
          icon: <IconBulletList />,
          onClick: () => reviewOrganization("list"),
        },
        {
          id: "organization-selected",
          label: "Selected",
          icon: <IconCheckboxChecked />,
          onClick: () => reviewOrganization("selected"),
        },
      ],
    },
    {
      id: "rescan",
      label: "Rescan Library",
      icon: <IconRefresh />,
      keywords: "reconcile index files disk",
      shortcut: shortcutGlyphs("library.rescan"),
      onClick: () => void runNewAction(rescanLibrary),
    },
    {
      id: "health",
      label: "Library Health",
      icon: <IconShieldCheck />,
      keywords: "status problems failed missing thumbnails posters check",
      onClick: () => openSettings("health"),
    },
    {
      id: "verify",
      label: "Verify Integrity",
      icon: <IconShieldCheck />,
      keywords: "check missing orphan files disk",
      onClick: () => void runNewAction(verifyIntegrity),
    },
    {
      type: "submenu",
      id: "repair-library",
      label: "Repair Library",
      icon: <IconSettingsWrench />,
      keywords: "fix maintenance metadata filenames thumbnails content",
      items: [
        {
          id: "repair-thumbnails",
          label: "Repair Thumbnails",
          icon: <IconImage />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "thumbnails",
            }),
        },
        {
          id: "repair-physical-file-names",
          label: "Repair Physical File Names",
          icon: <IconRename />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "physical-file-names",
            }),
        },
        {
          id: "repair-invalid-content",
          label: "Repair Invalid Content",
          icon: <IconFileAlert />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "invalid-content",
            }),
        },
        {
          id: "repair-save-metadata",
          label: "Repair Save Metadata",
          icon: <IconFileSettings />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "save-metadata",
            }),
        },
        {
          id: "repair-eagle-previews",
          label: "Remove Duplicate Eagle Previews",
          icon: <IconCopy />,
          keywords: "eagle thumbnail duplicate",
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "eagle-previews",
            }),
        },
      ],
    },
    {
      id: "debug-report",
      label: "Export Debug Report",
      icon: <IconReportFile />,
      keywords: "diagnostics support privacy redacted",
      onClick: () => void runNewAction(exportDebugReport),
    },
  ];
}
