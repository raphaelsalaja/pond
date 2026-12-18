import type { Source } from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import type { BlankDocumentKind } from "@shared/blank-documents";
import { getLocale, messages } from "@shared/i18n";
import type { EagleImportProgress } from "@shared/saves-import-contracts";
import { z } from "zod";
import { showSavesInLibrary } from "@/features/library/lib/show-saves";
import { openDuplicateReview } from "@/features/library/state/duplicate-review";
import { folders } from "@/features/library/state/folders";
import { getLibraryNav } from "@/features/library/state/library-chrome";
import { openOrganizationReview } from "@/features/library/state/organization-review";
import { savedViews } from "@/features/library/state/saved-views";
import {
  asUrlList,
  createNoteSave,
  importClipboardWithDuplicateReview,
  importFilesWithDuplicateReview,
  libraryViewContext,
  selectOnlySave,
  showImportedAction,
} from "@/features/saves";
import { openSave, selection } from "@/features/saves/navigation";
import { openSources } from "@/features/sources";
import { tagCreation } from "@/features/tags";
import { getAppHistory } from "@/shared/lib/app-router";
import { errorCopy } from "@/shared/lib/error-copy";
import { formatNumber } from "@/shared/lib/format";
import { REVEAL_LABEL } from "@/shared/lib/platform";
import { notify, updateNotification } from "@/shared/lib/toast";

const SaveResultSchema = z.object({
  ok: z.boolean(),
  id: z.string().optional(),
  ids: z.array(z.string()).optional(),
  reason: z.string().optional(),
});

const t = messages("libraryMenus");

const LIST_FORMAT = new Intl.ListFormat(getLocale(), { type: "conjunction" });

/** A count for a plural message: `count` picks the form, `number` is what shows. */
function counted(count: number) {
  return { count, number: formatNumber(count) };
}

function parseImportLinks(text: string): Array<string> {
  const urls = asUrlList(text);
  if (
    !urls ||
    urls.some((value) => {
      try {
        const url = new URL(value);
        return !url.hostname || !["https:", "http:"].includes(url.protocol);
      } catch {
        return true;
      }
    })
  ) {
    throw new Error(t("newLinksInvalidMessage"));
  }
  return [...new Set(urls)];
}

export interface NewActionServices {
  notify: typeof notify;
  updateNotification: typeof updateNotification;
  refreshFolders: () => Promise<void>;
  startEditingFolder: (id: string) => void;
  openTagCreation: (kind: "tag" | "group") => void;
  openSavedViewEditor: (kind: "smart_folder" | "group") => void;
  openSource: (kind: "connect" | "watch", source: Source) => void;
  selectSave: (id: string) => void;
  openSave: (id: string) => void;
  showSaves: (ids: ReadonlyArray<string>, folderId?: string) => void;
  currentFolderId: () => string | null;
  onEagleImportProgress: (
    callback: (progress: EagleImportProgress) => void,
  ) => () => void;
}

export function createNewActions({
  notify,
  updateNotification,
  refreshFolders,
  startEditingFolder,
  openTagCreation,
  openSavedViewEditor,
  openSource,
  selectSave,
  openSave,
  showSaves,
  currentFolderId,
  onEagleImportProgress,
}: NewActionServices) {
  function reportSaved(ids: Array<string>, folderId?: string): void {
    notify({
      id: "new-import",
      title: t("newSavedToPond", counted(ids.length)),
      ...showImportedAction(
        ids,
        folderId ? (shown) => showSaves(shown, folderId) : showSaves,
      ),
    });
  }

  function reportDownloading(ids: Array<string>): void {
    notify({
      id: "new-import",
      title: t("newDownloading", counted(ids.length)),
      ...showImportedAction(ids, showSaves),
    });
  }

  async function runNewAction(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      notify({
        id: "new-import",
        title: t("newActionFailedMessage"),
        description: errorCopy(error, t("tryAgainMessage")),
        timeout: 5000,
      });
    }
  }

  function newFolder(parentId?: string): Promise<void> {
    return runNewAction(async () => {
      const name = t("untitledName");
      const input = parentId ? { name, parentId } : { name };
      const folder = await window.pond.query("folders.create", input);
      await refreshFolders();
      startEditingFolder(folder.id);
    });
  }

  function newTag(kind: "tag" | "tag-group"): void {
    openTagCreation(kind === "tag" ? "tag" : "group");
  }

  function newSource(kind: "connect" | "watch", source: Source): void {
    openSource(kind, source);
  }

  async function importPaths(
    kind: "files" | "folders",
    folderId?: string,
  ): Promise<void> {
    const picked = await window.pond.query("saves.pickImportPaths", {
      kind,
    });
    if (picked.paths.length === 0) return;
    await importFilePaths(picked.paths, folderId);
  }

  async function importFilePaths(
    paths: Array<string>,
    folderId?: string,
  ): Promise<void> {
    const result = SaveResultSchema.parse(
      await importFilesWithDuplicateReview(
        folderId ? { paths, folderIds: [folderId] } : { paths },
      ),
    );
    if (result.reason === "cancelled") return;
    if (!result.ok || !result.ids?.length) {
      throw new Error(t("newNoFilesImportedMessage"));
    }
    reportSaved(result.ids, folderId);
  }

  async function importLegacyLibrary(
    source: "ArtStation" | "Huaban" | "Pixave" | "Inboard",
  ): Promise<void> {
    const picked = await window.pond.query("saves.pickImportPaths", {
      kind: "folders",
    });
    if (picked.paths.length === 0) return;
    const result = SaveResultSchema.parse(
      await importFilesWithDuplicateReview({ paths: picked.paths }),
    );
    if (result.reason === "cancelled") return;
    if (!result.ok || !result.ids?.length) {
      throw new Error(t("newNoLegacyFilesMessage", { source }));
    }
    reportSaved(result.ids);
  }

  async function importClipboard(folderId?: string): Promise<void> {
    const result = SaveResultSchema.parse(
      await importClipboardWithDuplicateReview(
        folderId ? { folderIds: [folderId] } : {},
      ),
    );
    if (result.reason === "cancelled") return;
    if (!result.ok || !result.ids?.length) {
      throw new Error(t("newClipboardEmptyMessage"));
    }
    reportSaved(result.ids, folderId);
  }

  async function importBookmarks(folderId?: string): Promise<void> {
    const result = await window.pond.query(
      "saves.importBookmarks",
      folderId ? { folderId } : {},
    );
    if (!result.ok) {
      if (result.reason === "cancelled") return;
      throw new Error(result.error);
    }
    notify({
      id: "new-import",
      title: result.imported
        ? t("newImportedBookmarks", counted(result.imported))
        : t("nothingToImportMessage"),
      description:
        result.skipped > 0
          ? t("skippedCountMessage", { count: result.skipped })
          : undefined,
      timeout: 5000,
    });
  }

  async function importMymind(): Promise<void> {
    const result = await window.pond.query("saves.importMymind", {});
    if (!result.ok) {
      if (result.reason === "cancelled") return;
      throw new Error(result.error);
    }
    notify({
      id: "new-import",
      title: result.imported
        ? t("newImportedFromMymind", counted(result.imported))
        : t("nothingToImportMessage"),
      description:
        result.skipped > 0
          ? t("skippedCountMessage", { count: result.skipped })
          : undefined,
      timeout: 5000,
    });
  }

  async function importZotero(): Promise<void> {
    const picked = await window.pond.query("saves.pickZoteroLibrary", {});
    if (!picked.ok) return;
    const notificationId = notify({
      id: "new-import",
      title: t("newImportingZoteroMessage"),
      progress: { label: t("newZoteroProgressName") },
      timeout: 0,
    });
    const result = await window.pond.query("saves.importZotero", {
      path: picked.path,
    });
    if (!result.ok) {
      updateNotification({
        id: notificationId,
        title: t("newZoteroFailedMessage"),
        description: result.error,
        timeout: 5000,
      });
      return;
    }
    await refreshFolders();
    updateNotification({
      id: notificationId,
      title: result.imported
        ? t("newImportedFromZotero", counted(result.imported))
        : t("nothingToImportMessage"),
      description:
        [
          result.skipped > 0 &&
            t("skippedCountMessage", { count: result.skipped }),
          result.failed > 0 &&
            t("failedCountMessage", { count: result.failed }),
          result.missingFiles > 0 &&
            t("newFilesNotFound", counted(result.missingFiles)),
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      timeout: 5000,
    });
  }

  async function importDataExport(): Promise<void> {
    const result = await window.pond.query("saves.importDataExport", {});
    if (!result.ok) {
      if (result.reason === "cancelled") return;
      throw new Error(result.error);
    }
    await refreshFolders();
    const from = LIST_FORMAT.format(result.platforms);
    const connect = LIST_FORMAT.format(result.connect.map(sourceLabel));
    notify({
      id: "new-import",
      title: result.imported
        ? t("newImportedFromPlatforms", {
            ...counted(result.imported),
            platforms: from,
          })
        : t("nothingToImportMessage"),
      description:
        result.imported && connect
          ? t("newConnectToCaptureMessage", { sources: connect })
          : result.skipped > 0
            ? t("skippedCountMessage", { count: result.skipped })
            : undefined,
      timeout: 8000,
    });
  }

  async function importPageAssets(url: string): Promise<void> {
    const href = url.trim();
    if (!href) throw new Error(t("newPageLinkMissingMessage"));
    const notificationId = notify({
      id: "new-import",
      title: t("newExtractingAssetsMessage"),
      timeout: 0,
    });
    const result = await window.pond.query("saves.extractPageAssets", {
      url: href,
    });
    if (!result.ok && !result.queued && !result.imported) {
      updateNotification({
        id: notificationId,
        title: t("newExtractFailedMessage"),
        description: t("tryAgainMessage"),
        timeout: 5000,
      });
      return;
    }
    updateNotification({
      id: notificationId,
      title: result.queued
        ? t("newQueuedImages", counted(result.queued))
        : t("newNoLargeImagesMessage"),
      timeout: 5000,
    });
  }

  async function importEagle(): Promise<void> {
    const picked = await window.pond.query("saves.pickEagleLibrary", {});
    if (!picked.ok || !picked.path) return;
    const progressId = crypto.randomUUID();
    const notificationId = notify({
      id: "new-import",
      title: t("newImportingEagleMessage"),
      description: t("newPreparingLibraryMessage"),
      progress: { label: t("newEagleProgressName") },
      timeout: 0,
    });
    const unsubscribe = onEagleImportProgress((progress) => {
      if (progress.id !== progressId) return;
      const hasItems = progress.total > 0;
      updateNotification({
        id: notificationId,
        title: t("newImportingEagleMessage"),
        description: hasItems
          ? t("newEagleProgress", {
              ...counted(progress.total),
              processed: formatNumber(progress.processed),
            })
          : t("newCheckingLibraryMessage"),
        progress: {
          label: t("newEagleProgressName"),
          detail: t("newEagleProgressDetail", {
            imported: progress.imported,
            skipped: progress.skipped,
            failed: progress.failed,
          }),
          value: hasItems ? progress.processed : undefined,
          max: hasItems ? progress.total : undefined,
        },
        timeout: 0,
      });
    });
    const result = await window.pond
      .query("saves.importEagleLibrary", {
        path: picked.path,
        progressId,
      })
      .finally(unsubscribe);
    if (!result.ok && !result.imported && !result.skipped) {
      updateNotification({
        id: notificationId,
        title:
          result.error === "not_eagle_library"
            ? t("newNotEagleLibraryMessage")
            : t("newEagleFailedMessage"),
        description:
          result.error === "not_eagle_library"
            ? undefined
            : t("tryAgainMessage"),
        timeout: 5000,
      });
      return;
    }
    await refreshFolders();
    updateNotification({
      id: notificationId,
      title: result.imported
        ? t("newImportedItems", counted(result.imported))
        : t("nothingToImportMessage"),
      description: t("newSkippedFailedMessage", {
        skipped: result.skipped,
        failed: result.failed,
      }),
      timeout: 5000,
    });
  }

  async function importPondPackage(): Promise<void> {
    const result = await window.pond.query("saves.importPackage", {});
    if (!result.ok) {
      if (result.reason === "cancelled") return;
      throw new Error(result.error || t("newPackageFailedMessage"));
    }
    await refreshFolders();
    notify({
      id: "new-import",
      title: result.imported
        ? t("newImportedSaves", counted(result.imported))
        : t("nothingToImportMessage"),
      description: result.skipped
        ? t("skippedCountMessage", { count: result.skipped })
        : undefined,
      timeout: 5000,
    });
  }

  async function importEaglePackage(): Promise<void> {
    const result = await window.pond.query("saves.importEaglePackage", {});
    if (!result.ok) {
      if (result.reason === "cancelled") return;
      throw new Error(result.error || t("newEaglePackageFailedMessage"));
    }
    await refreshFolders();
    notify({
      id: "new-import",
      title: result.imported
        ? t("newImportedSaves", counted(result.imported))
        : t("nothingToImportMessage"),
      description: result.skipped
        ? t("skippedCountMessage", { count: result.skipped })
        : undefined,
      timeout: 5000,
    });
  }

  async function createNote(): Promise<void> {
    const id = await createNoteSave();
    await placeCreatedSave(id);
    openSave(id);
  }

  async function createBlankDocument(kind: BlankDocumentKind): Promise<void> {
    const result = SaveResultSchema.parse(
      await window.pond.query("saves.createBlankDocument", {
        kind,
        folderId: currentFolderId(),
      }),
    );
    if (!result.ok || !result.id) {
      throw new Error(t("newDocumentFailedMessage"));
    }
    selectSave(result.id);
  }

  async function placeCreatedSave(id: string): Promise<void> {
    const folderId = currentFolderId();
    if (folderId) {
      await window.pond.query("folders.addSaves", {
        folderId,
        saveIds: [id],
      });
    }
    selectSave(id);
  }

  function newSmartFolder(): void {
    openSavedViewEditor("smart_folder");
  }

  function findDuplicates(scope: "all" | "list" | "selected"): void {
    if (scope === "all") {
      openDuplicateReview({});
      return;
    }
    if (scope === "list") {
      openDuplicateReview({ ids: [...libraryViewContext.filteredIds()] });
      return;
    }
    const ids = selection.snapshot();
    if (ids.length === 0) {
      notify({
        id: "new-import",
        title: t("newSelectSavesFirstMessage"),
        description: t("newSelectSavesFirstDescription"),
      });
      return;
    }
    openDuplicateReview({ ids: [...ids] });
  }

  function reviewOrganization(scope: "all" | "list" | "selected"): void {
    if (scope === "all") {
      openOrganizationReview();
      return;
    }
    const ids =
      scope === "list"
        ? libraryViewContext.filteredIds()
        : selection.snapshot();
    if (ids.length < 3) {
      notify({
        id: "organization-review",
        title: t("newSelectMoreSavesMessage"),
        description: t("newSelectMoreSavesDescription"),
      });
      return;
    }
    openOrganizationReview(ids);
  }

  async function rescanLibrary(): Promise<void> {
    const notificationId = notify({
      id: "new-import",
      title: t("newRescanningMessage"),
      timeout: 0,
    });
    const result = await window.pond.query("library.rescan", {});
    updateNotification({
      id: notificationId,
      title:
        result.updated === 0
          ? t("newLibraryUpToDateMessage")
          : t("newRescanUpdated", {
              ...counted(result.total),
              updated: formatNumber(result.updated),
            }),
    });
  }

  async function verifyIntegrity(): Promise<void> {
    const notificationId = notify({
      id: "new-import",
      title: t("newVerifyingMessage"),
      timeout: 0,
    });
    const result = await window.pond.query("library.verifyIntegrity", {});
    if (!result.ok) {
      updateNotification({
        id: notificationId,
        title: t("newVerifyFailedMessage"),
        description: result.error,
        timeout: 5000,
      });
      return;
    }
    const missing = result.missing?.length ?? 0;
    const orphans = result.orphans?.length ?? 0;
    const errorCount = Object.keys(result.errors ?? {}).length;
    if (missing === 0 && orphans === 0 && errorCount === 0) {
      updateNotification({
        id: notificationId,
        title: t("newLibraryHealthyMessage"),
      });
      return;
    }
    const missingText =
      missing > 0 ? t("newMissingSaves", counted(missing)) : undefined;
    const orphansText =
      orphans > 0 ? t("newOrphanFiles", counted(orphans)) : undefined;
    const title =
      missingText && orphansText
        ? t("newVerifyProblemsMessage", {
            missing: missingText,
            orphans: orphansText,
          })
        : (missingText ??
          orphansText ??
          (errorCount > 0 ? t("newVerifyErrorsMessage") : ""));
    updateNotification({
      id: notificationId,
      title,
      description:
        result.errors?.library ??
        t("newVerifyRevealDescription", { reveal: REVEAL_LABEL }),
      timeout: 5000,
    });
  }

  async function exportDebugReport(): Promise<void> {
    const result = await window.pond.query("library.exportDebugReport", {});
    if (!result.ok && result.reason !== "cancelled") {
      throw new Error(t("newDebugReportFailedMessage"));
    }
    if (result.ok) {
      notify({ id: "debug-report", title: t("newDebugReportExportedTitle") });
    }
  }

  async function importLinks(
    text: string,
    folderId?: string,
  ): Promise<Array<string>> {
    const urls = parseImportLinks(text);
    const failed: Array<string> = [];
    const added: Array<string> = [];
    for (const url of urls) {
      try {
        const result = SaveResultSchema.parse(
          await window.pond.query(
            "saves.quickAdd",
            folderId ? { url, folderId } : { url },
          ),
        );
        if (!result.ok) failed.push(url);
        else if (result.id) added.push(result.id);
      } catch {
        failed.push(url);
      }
    }
    if (added.length > 0) reportDownloading(added);
    return failed;
  }

  return {
    runNewAction,
    newFolder,
    newTag,
    newSource,
    importPaths,
    importFilePaths,
    importLegacyLibrary,
    importClipboard,
    importBookmarks,
    importMymind,
    importZotero,
    importDataExport,
    importPageAssets,
    importEagle,
    importEaglePackage,
    importPondPackage,
    createNote,
    createBlankDocument,
    newSmartFolder,
    findDuplicates,
    reviewOrganization,
    rescanLibrary,
    verifyIntegrity,
    exportDebugReport,
    parseImportLinks,
    importLinks,
  };
}

export const {
  runNewAction,
  newFolder,
  newTag,
  newSource,
  importPaths,
  importFilePaths,
  importLegacyLibrary,
  importClipboard,
  importBookmarks,
  importMymind,
  importZotero,
  importDataExport,
  importPageAssets,
  importEagle,
  importEaglePackage,
  importPondPackage,
  createNote,
  createBlankDocument,
  newSmartFolder,
  findDuplicates,
  reviewOrganization,
  rescanLibrary,
  verifyIntegrity,
  exportDebugReport,

  importLinks,
} = createNewActions({
  notify,
  updateNotification,
  refreshFolders: () => folders.refresh(),
  startEditingFolder: (id) => folders.startEditing(id),
  openTagCreation: (kind) => {
    getAppHistory()?.push("/tags");
    tagCreation.request(kind);
  },
  openSavedViewEditor: (kind) => savedViews.openEditor({ kind }),
  openSource: (kind, source) => openSources({ type: kind, source }),
  selectSave: selectOnlySave,
  openSave,
  showSaves: (ids, folderId) => showSavesInLibrary(ids, folderId),
  currentFolderId: () => {
    const nav = getLibraryNav();
    return nav?.kind === "folder" ? nav.id : null;
  },
  onEagleImportProgress: (callback) =>
    window.pond.onEagleImportProgress(callback),
});
