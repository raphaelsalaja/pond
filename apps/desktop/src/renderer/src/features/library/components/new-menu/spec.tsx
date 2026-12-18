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
import { messages } from "@shared/i18n";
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

const t = messages("libraryMenus");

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
      label: t("newNoteLabel"),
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
      label: t("newMenuLabel"),
      icon: <IconFolder />,
      keywords: "create folder tag document",
      items: [
        {
          id: "folder",
          label: t("newFolderLabel"),
          icon: <IconFolder />,
          keywords: "organize directory",
          shortcut: libraryShortcut("library.new-folder"),
          onClick: () => {
            void newFolder(folderId);
          },
        },
        {
          id: "folder-template",
          label: t("newFolderFromTemplateLabel"),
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
            label: t("newSmartFolderLabel"),
            icon: <IconFolderSearch />,
            keywords: "filter rules saved view",
            onClick: () => newSmartFolder(),
          },
          {
            id: "watched-folder",
            label: t("newWatchedFolderLabel"),
            icon: <IconFolderRefresh />,
            keywords: "auto import directory local files copy",
            onClick: () => void runNewAction(pickWatchedFolder),
          },
          {
            id: "tag",
            label: t("newTagLabel"),
            icon: <IconTag />,
            keywords: "label organize",
            shortcut: shortcutGlyphs("library.new-tag"),
            onClick: () => newTag("tag"),
          },
          {
            id: "tag-group",
            label: t("newTagGroupLabel"),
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
      label: t("importLabel"),
      icon: <IconDownload />,
      keywords: "files folders links clipboard bookmarks packages library",
      items: [
        {
          id: "files",
          label: t("newImportFilesLabel"),
          icon: <IconFile />,
          keywords: "from image video audio pdf font document text file media",
          shortcut: libraryShortcut("library.import-files"),
          onClick: () =>
            void runNewAction(() => importPaths("files", folderId)),
        },
        {
          id: "folders",
          label: t("newImportFoldersLabel"),
          icon: <IconFolderOpen />,
          keywords: "from directory media",
          shortcut: libraryShortcut("library.import-folders"),
          onClick: () =>
            void runNewAction(() => importPaths("folders", folderId)),
        },
        {
          id: "links",
          label: t("newImportLinksLabel"),
          icon: <IconLink2 />,
          keywords: "url website bookmark save",
          shortcut: libraryShortcut("library.import-links"),
          onClick: () => newMenuDialog.open({ kind: "links", folderId }),
        },
        {
          id: "download",
          label: t("newDownloadLabel"),
          icon: <IconArchiveDownload />,
          keywords: "youtube yt-dlp clip trim mp3 m4a transcript playlist",
          shortcut: libraryShortcut("library.download"),
          onClick: () => downloadDialog.open([], folderId ?? null),
        },
        {
          id: "clipboard",
          label: t("newImportClipboardLabel"),
          icon: <IconClipboardArrowIn />,
          keywords: "paste image files",
          onClick: () => void runNewAction(() => importClipboard(folderId)),
        },
        ...libraryOnly([
          {
            id: "bookmarks",
            label: t("newImportBookmarksLabel"),
            icon: <IconGlobe />,
            keywords: "netscape chrome safari html bookmark file",
            onClick: () => void runNewAction(() => importBookmarks()),
          },
          {
            id: "mymind",
            label: t("newImportMymindLabel"),
            icon: <IconFolderImport />,
            keywords: "mymind cards csv export migrate",
            onClick: () => void runNewAction(importMymind),
          },
          {
            id: "zotero",
            label: t("newImportZoteroLabel"),
            icon: <IconFolderImport />,
            keywords: "zotero papers research pdf citations references library",
            onClick: () => void runNewAction(importZotero),
          },
          {
            id: "data-export",
            label: t("newImportDataExportLabel"),
            icon: <IconFolderImport />,
            keywords:
              "archive takeout zip twitter x instagram tiktok youtube reddit likes migrate",
            onClick: () => void runNewAction(importDataExport),
          },
          {
            id: "page-assets",
            label: t("newImportPageAssetsLabel"),
            icon: <IconImageSparkle />,
            keywords: "extract images website scrape batch",
            onClick: () => {
              Dialog.prompt({
                title: t("newImportPageAssetsLabel"),
                description: t("newPageAssetsDescription"),
                confirmLabel: t("importLabel"),
                placeholder: "https://",
                emptyError: t("newPageAssetsEmptyMessage"),
                onConfirm: (url) =>
                  void runNewAction(() => importPageAssets(url)),
              });
            },
          },
          {
            id: "eagle-package",
            label: t("newImportEaglePackageLabel"),
            icon: <IconArchiveDownload />,
            keywords: "eagle archive package migrate",
            onClick: () => void runNewAction(importEaglePackage),
          },
          {
            id: "pond-package",
            label: t("newImportPondPackageLabel"),
            icon: <IconArchiveDownload />,
            keywords: "archive package migrate",
            onClick: () => void runNewAction(importPondPackage),
          },
          {
            id: "eagle",
            label: t("newImportEagleLibraryLabel"),
            icon: <IconDownload />,
            keywords: "migrate archive package",
            onClick: () => void runNewAction(importEagle),
          },
          {
            type: "submenu",
            id: "legacy-library",
            label: t("newImportLegacyLibraryLabel"),
            icon: <IconFolderImport />,
            keywords: "artstation huaban pixave inboard migrate export",
            items: (["ArtStation", "Huaban", "Pixave", "Inboard"] as const).map(
              (source) => ({
                id: `legacy-${source.toLowerCase()}`,
                label: t("newImportLegacyExportLabel", { source }),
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
        label: t("newSourcesLabel"),
        icon: <IconUserPlus />,
        keywords: "connect watch accounts",
        items: [
          {
            type: "submenu",
            id: "connect",
            label: t("newSourceLabel"),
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
            label: t("newWatchLabel"),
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
        label: t("newLibraryLabel"),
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
      label: t("newFindDuplicatesLabel"),
      icon: <IconDuplicate />,
      keywords: "scan similar exact",
      items: [
        {
          id: "duplicates-all",
          label: t("newScanAllLabel"),
          icon: <IconScan />,
          keywords: "library",
          onClick: () => findDuplicates("all"),
        },
        {
          id: "duplicates-list",
          label: t("newCurrentListLabel"),
          icon: <IconBulletList />,
          keywords: "folder view filter",
          onClick: () => findDuplicates("list"),
        },
        {
          id: "duplicates-selected",
          label: t("newSelectedLabel"),
          icon: <IconCheckboxChecked />,
          keywords: "selection",
          onClick: () => findDuplicates("selected"),
        },
      ],
    },
    {
      type: "submenu",
      id: "review-organization",
      label: t("newReviewOrganizationLabel"),
      icon: <IconFolderSearch />,
      keywords: "cluster classify labels folders related",
      items: [
        {
          id: "organization-all",
          label: t("newAllSavesLabel"),
          icon: <IconLibrary />,
          onClick: () => reviewOrganization("all"),
        },
        {
          id: "organization-list",
          label: t("newCurrentListLabel"),
          icon: <IconBulletList />,
          onClick: () => reviewOrganization("list"),
        },
        {
          id: "organization-selected",
          label: t("newSelectedLabel"),
          icon: <IconCheckboxChecked />,
          onClick: () => reviewOrganization("selected"),
        },
      ],
    },
    {
      id: "rescan",
      label: t("newRescanLibraryLabel"),
      icon: <IconRefresh />,
      keywords: "reconcile index files disk",
      shortcut: shortcutGlyphs("library.rescan"),
      onClick: () => void runNewAction(rescanLibrary),
    },
    {
      id: "health",
      label: t("newLibraryHealthLabel"),
      icon: <IconShieldCheck />,
      keywords: "status problems failed missing thumbnails posters check",
      onClick: () => openSettings("health"),
    },
    {
      id: "verify",
      label: t("newVerifyIntegrityLabel"),
      icon: <IconShieldCheck />,
      keywords: "check missing orphan files disk",
      onClick: () => void runNewAction(verifyIntegrity),
    },
    {
      type: "submenu",
      id: "repair-library",
      label: t("newRepairLibraryLabel"),
      icon: <IconSettingsWrench />,
      keywords: "fix maintenance metadata filenames thumbnails content",
      items: [
        {
          id: "repair-thumbnails",
          label: t("newRepairThumbnailsLabel"),
          icon: <IconImage />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "thumbnails",
            }),
        },
        {
          id: "repair-physical-file-names",
          label: t("newRepairFileNamesLabel"),
          icon: <IconRename />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "physical-file-names",
            }),
        },
        {
          id: "repair-invalid-content",
          label: t("newRepairInvalidContentLabel"),
          icon: <IconFileAlert />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "invalid-content",
            }),
        },
        {
          id: "repair-save-metadata",
          label: t("newRepairMetadataLabel"),
          icon: <IconFileSettings />,
          onClick: () =>
            newMenuDialog.open({
              kind: "repair",
              repair: "save-metadata",
            }),
        },
        {
          id: "repair-eagle-previews",
          label: t("newRemoveEaglePreviewsLabel"),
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
      label: t("newExportDebugReportLabel"),
      icon: <IconReportFile />,
      keywords: "diagnostics support privacy redacted",
      onClick: () => void runNewAction(exportDebugReport),
    },
  ];
}
