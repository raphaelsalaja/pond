import { SOURCES } from "@pond/schema/source-ids";
import { EXTERNAL_SOURCE_IDS, sourceLabel } from "@pond/schema/sources";
import { isWatchableSource } from "@pond/schema/watches";
import type { BlankDocumentKind } from "../shared/blank-documents";
import type { MenuActionId } from "../shared/constants";
import { messages } from "../shared/i18n";
import { watchSourceName } from "../shared/watch-source";
import {
  fileMenuAutoImportLabels,
  fileMenuDuplicatesLabels,
  fileMenuImportLabels,
  fileMenuNewLabels,
} from "./file-menu";

const t = messages("appMenu");

export interface TrayStatusInput {
  libraryName: string;
  active: number;
  ingesting: number;
  inflight: number;
}

interface TrayTemplateItem {
  label?: string;
  type?: "separator";
  enabled?: boolean;
  accelerator?: string;
  registerAccelerator?: boolean;
  role?: "quit";
  click?: () => void;
  submenu?: Array<TrayTemplateItem>;
}

export interface TrayTemplateActions {
  onOpenDownloads?: () => void | Promise<void>;
  onOpenSettings: () => void | Promise<void>;
  onMenuAction: (id: MenuActionId) => void | Promise<void>;
}

export interface TrayAccelerators {
  newFolder?: string;
  newNote?: string;
  newTag?: string;
  newTagGroup?: string;
  importFiles?: string;
  importFolders?: string;
  importLinks?: string;
  rescan?: string;
  search?: string;
  sources?: string;
  downloads?: string;
  trash?: string;
  settings?: string;
}

export interface TrayBlankDocument {
  kind: BlankDocumentKind;
  label: string;
}

export function trayHeaderLabel(
  input: Pick<TrayStatusInput, "libraryName" | "active">,
): string {
  return t("trayLibraryStatus", {
    library: input.libraryName,
    count: input.active,
  });
}

export function traySavingLabel(
  input: Pick<TrayStatusInput, "ingesting" | "inflight">,
): string | null {
  const { ingesting, inflight } = input;
  if (ingesting <= 0) return null;
  if (inflight <= 0) return t("trayWaitingStatus", { count: ingesting });
  if (inflight >= ingesting) return t("traySavingStatus", { count: ingesting });
  return t("traySavingProgressStatus", { inflight, total: ingesting });
}

/** The menu bar icon shows a dot while Saves are running, not while they only wait in the queue. */
export function trayShowsDot(
  input: Pick<TrayStatusInput, "inflight">,
): boolean {
  return input.inflight > 0;
}

export function trayVersionLabel(version: string): string {
  return t("trayVersionStatus", { version });
}

export function buildTrayTemplate(
  status: TrayStatusInput,
  actions: TrayTemplateActions,
  options: {
    version: string;
    accelerators?: TrayAccelerators;
    blankDocuments?: ReadonlyArray<TrayBlankDocument>;
  },
): Array<TrayTemplateItem> {
  const accelerators = options.accelerators ?? {};
  const newLabels = fileMenuNewLabels();
  const importLabels = fileMenuImportLabels();
  const duplicatesLabels = fileMenuDuplicatesLabels();
  const run = (
    label: string,
    id: MenuActionId,
    accelerator?: string,
  ): TrayTemplateItem => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: () => void actions.onMenuAction(id),
  });

  const template: Array<TrayTemplateItem> = [
    {
      label: trayHeaderLabel(status),
      enabled: false,
    },
  ];

  const saving = traySavingLabel(status);
  if (saving) {
    template.push({
      label: saving,
      click: () => void actions.onOpenDownloads?.(),
    });
  }

  template.push(
    { type: "separator" },
    {
      label: t("fileNewLabel"),
      submenu: [
        run(newLabels[0], "library.new-folder", accelerators.newFolder),
        run(newLabels[1], "library.new-smart-folder"),
        run(newLabels[2], "library.new-smart-folder-group"),
        { type: "separator" },
        run(newLabels[4], "library.new-note", accelerators.newNote),
        ...(options.blankDocuments ?? []).map((doc) =>
          run(doc.label, `library.new-blank-${doc.kind}`),
        ),
        { type: "separator" },
        run(t("fileNewTagLabel"), "library.new-tag", accelerators.newTag),
        run(
          t("fileNewTagGroupLabel"),
          "library.new-tag-group",
          accelerators.newTagGroup,
        ),
      ],
    },
    {
      label: t("fileImportLabel"),
      submenu: [
        run(importLabels[0], "library.import-files", accelerators.importFiles),
        run(
          importLabels[1],
          "library.import-folders",
          accelerators.importFolders,
        ),
        run(importLabels[2], "library.import-links", accelerators.importLinks),
        run(t("fileDownloadMediaLabel"), "library.download"),
        run(t("fileImportClipboardLabel"), "library.import-clipboard"),
        { type: "separator" },
        run(t("fileImportBookmarksLabel"), "library.import-bookmarks"),
        run(t("fileImportMymindLabel"), "library.import-mymind"),
        run(t("fileImportZoteroLabel"), "library.import-zotero"),
        run(t("fileImportDataExportLabel"), "library.import-data-export"),
        run(t("fileImportPageAssetsLabel"), "library.import-page-assets"),
        { type: "separator" },
        run(importLabels[3], "library.import-eagle"),
        run(importLabels[4], "library.import-package"),
        { type: "separator" },
        {
          label: t("trayAutoImportLabel"),
          submenu: [
            run(fileMenuAutoImportLabels()[0], "library.auto-import-folder"),
          ],
        },
      ],
    },
    {
      label: t("goSourcesLabel"),
      submenu: [
        {
          label: t("libraryNewSourceLabel"),
          submenu: EXTERNAL_SOURCE_IDS.map((source) =>
            run(sourceLabel(source), `library.connect-${source}`),
          ),
        },
        {
          label: t("libraryNewWatchLabel"),
          submenu: SOURCES.filter(isWatchableSource).map((source) =>
            run(watchSourceName(source), `library.watch-${source}`),
          ),
        },
      ],
    },
    {
      label: t("libraryMenuLabel"),
      submenu: [
        {
          label: t("libraryFindDuplicatesLabel"),
          submenu: [
            run(duplicatesLabels[0], "library.find-duplicates-all"),
            run(duplicatesLabels[1], "library.find-duplicates-list"),
            run(duplicatesLabels[2], "library.find-duplicates-selected"),
          ],
        },
        { type: "separator" },
        run(t("libraryRescanLabel"), "library.rescan", accelerators.rescan),
        run(t("libraryVerifyIntegrityLabel"), "library.verify-integrity"),
      ],
    },
    {
      label: t("trayNavigateLabel"),
      submenu: [
        run(t("goInboxLabel"), "nav.inbox"),
        run(t("libraryMenuLabel"), "nav.library"),
        run(t("traySearchLabel"), "library.search", accelerators.search),
        run(t("goSourcesLabel"), "nav.sources", accelerators.sources),
        run(t("goDownloadsLabel"), "nav.downloads", accelerators.downloads),
        run(t("goTagsLabel"), "nav.tags"),
        run(t("trayFishLabel"), "nav.agent"),
        { type: "separator" },
        run(t("goTrashLabel"), "nav.trash", accelerators.trash),
        run(t("goUncategorizedLabel"), "nav.uncategorized"),
        run(t("goUntaggedLabel"), "nav.untagged"),
        { type: "separator" },
        {
          label: t("appSettingsLabel"),
          accelerator: accelerators.settings,
          registerAccelerator: false,
          click: () => void actions.onOpenSettings(),
        },
      ],
    },
    { type: "separator" },
    {
      label: t("trayQuitLabel"),
      accelerator: "CommandOrControl+Q",
      role: "quit",
    },
    { type: "separator" },
    { label: trayVersionLabel(options.version), enabled: false },
  );

  return template;
}
