import {
  IconArchive,
  IconArchiveExport,
  IconConversion,
  IconFileExport,
  IconFileZip,
  IconGlobe,
  IconLink2,
  IconGauge,
  IconImage,
  IconImageBinary,
  IconImageMinus,
  IconImageSparkle,
  IconImageUpscale,
  IconShieldCheck,
  IconTableDownload,
  IconVideo,
} from "@pond/icons";
import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { isAuxiliaryKind } from "@shared/save-file-names";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import {
  exportSelectionCsv,
  exportSelectionFiles,
  exportSelectionSharePage,
} from "@/features/saves/lib/selection";
import { shareSaves } from "@/features/share-links";
import { formatBytes, formatNumber } from "@/shared/lib/format";
import { IS_MAC } from "@/shared/lib/platform";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";
import { glyph, withNotes } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

/** A Note's generated `thumbnail.png` is not an image to compress. */
function compressibleImageCount(context: SaveMenuContext): number {
  return context.saves.filter((save) =>
    save.files.some(
      (file) =>
        !isAuxiliaryKind(file.kind) &&
        /\.(gif|jpe?g|jfif|png|svg|webp)$/i.test(file.path),
    ),
  ).length;
}

function compressibleVideoCount(context: SaveMenuContext): number {
  return context.saves.filter((save) =>
    save.files.some((file) => /\.(mp4|m4v|mov)$/i.test(file.path)),
  ).length;
}

function confirmCompressVideos(ids: Array<string>): void {
  Dialog.confirm({
    title: t("compressVideosConfirmTitle"),
    description: t("compressVideosConfirmDescription"),
    confirmLabel: t("compressConfirmLabel"),
    onConfirm: () => compressVideos(ids),
  });
}

function compressVideos(ids: Array<string>): void {
  void window.pond
    .query("conversion.compressVideos", { ids, quality: "balanced" })
    .then((job) => {
      notify({
        id: `video-compression-${job.id}`,
        title: t("compressingVideosTitle"),
      });
      void pollVideoCompression(job.id);
    })
    .catch(() => {
      notify({
        id: "video-compression",
        title: t("compressVideosFailedMessage"),
      });
    });
}

async function pollVideoCompression(id: string): Promise<void> {
  const job = await window.pond.query("conversion.status", { id });
  if (!job) return;
  if (job.status === "running") {
    notify({
      id: `video-compression-${id}`,
      title: t("compressingVideosProgressTitle", {
        completed: job.completed,
        total: job.total,
      }),
    });
    setTimeout(() => void pollVideoCompression(id), 1000);
    return;
  }
  const saved = formatBytes(Math.max(0, job.bytesBefore - job.bytesAfter));
  const notes = [
    job.skipped > 0 ? t("skippedCountMessage", { count: job.skipped }) : "",
    job.failed > 0
      ? t("compressFailedCountMessage", { count: job.failed })
      : "",
  ].filter(Boolean);
  notify({
    id: `video-compression-${id}`,
    title:
      job.status === "complete"
        ? withNotes(
            t("videosCompressedMessage", {
              count: job.changed,
              number: formatNumber(job.changed),
              size: saved,
            }),
            notes,
          )
        : job.status === "cancelled"
          ? t("videoCompressionCanceledTitle")
          : job.error || t("compressVideosFailedMessage"),
  });
}

function startWebpConvert(
  ids: Array<string>,
  fileIndex: number,
  format: "png" | "jpeg",
) {
  return window.pond.query("conversion.start", {
    ids,
    fileIndex,
    preset: {
      id: `webp-${format}`,
      name: format === "png" ? "PNG" : "JPG",
      format,
      width: null,
      height: null,
      quality: format === "png" ? 100 : 90,
      lossless: false,
      start: 0,
      duration: 5,
      fps: 12,
    },
  });
}

interface CompressionCopy {
  busy: string;
  done: (changed: number) => string;
  failed: string;
}

function doneMessage(
  key:
    | "imagesConvertedMessage"
    | "imagesUpscaledMessage"
    | "imagesUpdatedMessage"
    | "imagesCompressedMessage",
): (changed: number) => string {
  return (changed) => t(key, { count: changed, number: formatNumber(changed) });
}

function compressionCopy(
  mode: "lossless" | "quality" | "webp" | "upscale" | "remove-background",
): CompressionCopy {
  if (mode === "webp") {
    return {
      busy: t("convertingToWebpTitle"),
      done: doneMessage("imagesConvertedMessage"),
      failed: t("convertImagesFailedMessage"),
    };
  }
  if (mode === "upscale") {
    return {
      busy: t("upscalingImagesTitle"),
      done: doneMessage("imagesUpscaledMessage"),
      failed: t("upscaleImagesFailedMessage"),
    };
  }
  if (mode === "remove-background") {
    return {
      busy: t("removingBackgroundsTitle"),
      done: doneMessage("imagesUpdatedMessage"),
      failed: t("removeBackgroundsFailedMessage"),
    };
  }
  return {
    busy: t("compressingImagesTitle"),
    done: doneMessage("imagesCompressedMessage"),
    failed: t("compressImagesFailedMessage"),
  };
}

function compressImages(
  ids: Array<string>,
  fileIndex: number,
  mode: "lossless" | "quality" | "webp" | "upscale" | "remove-background",
): void {
  const copy = compressionCopy(mode);
  void window.pond
    .query("conversion.compress", {
      ids,
      fileIndex,
      mode,
      quality: 85,
    })
    .then((job) => {
      notify({
        id: `image-compression-${job.id}`,
        title: copy.busy,
      });
      void pollCompression(job.id, copy);
    })
    .catch(() => {
      notify({ id: "image-compression", title: copy.failed });
    });
}

async function pollCompression(
  id: string,
  copy: Pick<CompressionCopy, "done" | "failed">,
): Promise<void> {
  const job = await window.pond.query("conversion.status", { id });
  if (!job) return;
  if (job.status === "running") {
    setTimeout(() => void pollCompression(id, copy), 500);
    return;
  }
  notify({
    id: `image-compression-${id}`,
    title:
      job.status === "complete"
        ? withNotes(
            copy.done(job.changed),
            job.skipped > 0
              ? [t("skippedCountMessage", { count: job.skipped })]
              : [],
          )
        : job.status === "cancelled"
          ? t("imageCompressionCanceledTitle")
          : job.error || copy.failed,
    action:
      job.status === "complete" && job.changed > 0
        ? {
            label: t("undoLabel"),
            onClick: () => {
              void window.pond.undo();
            },
          }
        : undefined,
  });
}

export async function exportWebp(ids: Array<string>): Promise<void> {
  const result = await window.pond.query("saves.exportWebp", { ids });
  if (!result.ok) {
    if (result.reason === "cancelled") return;
    notify({ id: "webp-export", title: result.error });
    return;
  }
  const notes = [
    result.failed > 0
      ? t("exportFailedCountMessage", { count: result.failed })
      : "",
    result.skipped > 0
      ? t("skippedSavesWithoutImageMessage", {
          count: result.skipped,
          number: formatNumber(result.skipped),
        })
      : "",
  ].filter(Boolean);
  notify({
    id: "webp-export",
    title: withNotes(
      t("webpExportedMessage", {
        count: result.exported,
        number: formatNumber(result.exported),
      }),
      notes,
    ),
  });
}

export function buildExportItems(
  context: SaveMenuContext,
  isMac = IS_MAC,
): Array<MenuItemSpec> {
  const {
    ids,
    hasFiles,
    hasWebpConvertibleImage,
    textOnly,
    fileIndex,
    isWebp,
  } = context;
  return [
    {
      id: "export-files",
      label: t("exportFilesLabel"),
      icon: glyph(IconFileExport),
      keywords: "files",
      hidden: !hasFiles,
      shortcut: shortcutGlyphs("save.export"),
      onClick: () => {
        void exportSelectionFiles(ids);
      },
    },
    {
      id: "export-files-zip",
      label: t("exportFilesAsZipLabel"),
      icon: glyph(IconFileZip),
      keywords: "files zip archive compress",
      hidden: !hasFiles,
      onClick: () => {
        void exportSelectionFiles(ids, { zip: true });
      },
    },
    {
      id: "export-converted",
      label: t("exportConvertedFilesLabel"),
      icon: glyph(IconConversion),
      hidden: !hasFiles || textOnly,
      onClick: () => saveLibraryBridge.openConversion(ids, fileIndex ?? 0),
    },
    {
      type: "submenu",
      label: t("compressImagesLabel"),
      icon: glyph(IconFileZip),
      hidden: compressibleImageCount(context) === 0,
      items: [
        {
          label: t("convertToWebpLabel"),
          icon: glyph(IconImage),
          onClick: () => compressImages(ids, fileIndex ?? 0, "webp"),
        },
        {
          label: t("losslessLabel"),
          icon: glyph(IconShieldCheck),
          onClick: () => compressImages(ids, fileIndex ?? 0, "lossless"),
        },
        {
          label: t("quality85Label"),
          icon: glyph(IconGauge),
          onClick: () => compressImages(ids, fileIndex ?? 0, "quality"),
        },
      ],
    },
    {
      label: t("compressVideosLabel"),
      icon: glyph(IconVideo),
      /** Windows and Linux may lack the HEVC decoder the compressed copies need. */
      hidden: !isMac || compressibleVideoCount(context) === 0,
      onClick: () => confirmCompressVideos(ids),
    },
    {
      type: "submenu",
      label: t("imageToolsLabel"),
      icon: glyph(IconImageSparkle),
      hidden: compressibleImageCount(context) === 0,
      items: [
        {
          label: t("removeBackgroundLabel"),
          icon: glyph(IconImageMinus),
          onClick: () =>
            compressImages(ids, fileIndex ?? 0, "remove-background"),
        },
        {
          label: t("upscale2xLabel"),
          icon: glyph(IconImageUpscale),
          onClick: () => compressImages(ids, fileIndex ?? 0, "upscale"),
        },
      ],
    },
    {
      label: t("exportAsWebpLabel"),
      icon: glyph(IconImage),
      hidden: !hasWebpConvertibleImage,
      onClick: () => {
        void exportWebp(ids);
      },
    },
    {
      label: t("convertToPngLabel"),
      icon: glyph(IconImageBinary),
      hidden: !isWebp,
      onClick: () => {
        void startWebpConvert(ids, fileIndex ?? 0, "png");
      },
    },
    {
      label: t("convertToJpgLabel"),
      icon: glyph(IconImage),
      hidden: !isWebp,
      onClick: () => {
        void startWebpConvert(ids, fileIndex ?? 0, "jpeg");
      },
    },
    {
      id: "export-eagle-package",
      label: t("exportEaglePackageLabel"),
      icon: glyph(IconArchive),
      keywords: "eagle package",
      onClick: () => {
        void window.pond
          .query("saves.exportEaglePackage", { ids })
          .then((result) => {
            if (!result.ok && result.reason !== "cancelled") {
              notify({
                id: "eagle-package-export",
                title: result.error || t("exportEaglePackageFailedMessage"),
              });
            } else if (result.ok) {
              notify({
                id: "eagle-package-export",
                title: t("eaglePackageExportedMessage"),
              });
            }
          });
      },
    },
    {
      label: t("exportPondPackageLabel"),
      icon: glyph(IconArchiveExport),
      keywords: "package",
      onClick: () => {
        void window.pond
          .query("saves.exportPackage", { ids })
          .then((result) => {
            if (!result.ok && result.reason !== "cancelled") {
              notify({
                id: "package-export",
                title: result.error || t("exportPackageFailedMessage"),
              });
            } else if (result.ok) {
              notify({
                id: "package-export",
                title: t("pondPackageExportedMessage"),
              });
            }
          });
      },
    },
    {
      id: "export-share-page",
      label: t("exportSharePageLabel"),
      icon: glyph(IconGlobe),
      keywords: "share page web html site browser",
      onClick: () => void exportSelectionSharePage(ids),
    },
    {
      id: "create-share-link",
      label: t("createShareLinkLabel"),
      icon: glyph(IconLink2),
      keywords: "share link public publish url",
      onClick: () => void shareSaves(ids),
    },
    {
      id: "export-csv",
      label: t("exportToCsvLabel"),
      icon: glyph(IconTableDownload),
      keywords: "csv",
      onClick: () => void exportSelectionCsv(ids),
    },
  ];
}

const EXPORT_POPUP_IDS = new Set([
  "export-files",
  "export-files-zip",
  "export-converted",
  "export-eagle-package",
  "export-csv",
]);

export function buildExportPopupItems(
  context: SaveMenuContext,
): Array<MenuItemSpec> {
  return buildExportItems(context).filter(
    (item) =>
      item.type !== "separator" &&
      "id" in item &&
      item.id !== undefined &&
      EXPORT_POPUP_IDS.has(item.id) &&
      !item.hidden,
  );
}
