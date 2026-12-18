import {
  IconArchive,
  IconArrowRotateAnticlockwise,
  IconArrowsExpandDiagonal,
  IconClipboardArrowIn,
  IconContrast,
  IconCopy,
  IconDownload,
  IconFile,
  IconFocus,
  IconGrid,
  IconGroup,
  IconImageMinus,
  IconImagePlus,
  IconMagicWand,
  IconMerge,
  IconRefresh,
  IconTrash,
  IconUngroup,
} from "@pond/icons";
import { splitPostKey } from "@pond/schema/filters/fields";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { createElement } from "react";
import { groupSaves } from "@/features/saves/lib/group-saves";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import { deriveTypeKind } from "@/features/saves/lib/media/units";
import { pondFileUrl } from "@/features/saves/lib/media/url";
import {
  archiveSitesForSelection,
  refreshDetailsForSelection,
} from "@/features/saves/lib/selection";
import { splitIntoSaves } from "@/features/saves/lib/split-save";
import { viewerMemory } from "@/features/saves/lib/viewer-memory";
import { inspect } from "@/features/saves/state/inspect";
import { openThumbnailViewer } from "@/features/saves/state/thumbnail-viewer";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";
import { getPrefsSnapshot, savePrefsSection } from "@/shared/state/prefs";
import { glyph } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

function buildThumbnailBackgroundItems(): Array<MenuItemSpec> {
  const thumbnailBackground =
    getPrefsSnapshot()?.viewer?.thumbnailBackground ?? "none";
  return (
    [
      ["none", t("thumbnailBackgroundNoneLabel")],
      ["black", t("thumbnailBackgroundBlackLabel")],
      ["gray", t("thumbnailBackgroundGrayLabel")],
      ["white", t("thumbnailBackgroundWhiteLabel")],
      ["grid", t("thumbnailBackgroundGridLabel")],
    ] as const
  ).map(([value, label]) => ({
    type: "checkbox",
    label,
    icon: createElement("span", {
      "aria-hidden": true,
      style: {
        width: 14,
        height: 14,
        border: "1px solid currentColor",
        borderRadius: 4,
        background:
          value === "grid"
            ? "conic-gradient(#b6b6b6 25%, #fff 0 50%, #b6b6b6 0 75%, #fff 0) 0 0 / 6px 6px"
            : value === "none"
              ? "linear-gradient(135deg, transparent 45%, currentColor 46% 54%, transparent 55%)"
              : value,
      },
    }),
    checked: thumbnailBackground === value,
    onCheckedChange: () => {
      void savePrefsSection("viewer", { thumbnailBackground: value });
    },
  }));
}

export function buildViewerDisplayItems(
  context: SaveMenuContext,
): Array<MenuItemSpec> {
  const visible =
    context.opened &&
    !context.batch &&
    deriveTypeKind(context.targetFile, context.save) === "image";
  const state = inspect.snapshot();

  return [
    {
      type: "checkbox",
      label: t("navigatorLabel"),
      icon: glyph(IconFocus),
      indicator: "check",
      hidden: !visible,
      checked: state.showNavigator,
      onCheckedChange: (checked) => inspect.setShowNavigator(checked),
    },
    {
      type: "checkbox",
      label: t("grayscaleLabel"),
      icon: glyph(IconContrast),
      indicator: "check",
      hidden: !visible,
      checked: state.grayscale,
      onCheckedChange: (checked) => inspect.setGrayscale(checked),
    },
  ];
}

function downloadVideoTitle(queued: number): string {
  if (queued === 0) return t("noVideosToDownloadMessage");
  return t("downloadingVideosMessage", { count: queued });
}

function removeVideoTitle(removed: number): string {
  if (removed === 0) return t("noVideosToRemoveMessage");
  return t("videosRemovedMessage", { count: removed });
}

export interface DetailMenuItems {
  file: Array<MenuItemSpec>;
  media: Array<MenuItemSpec>;
  organization: Array<MenuItemSpec>;
  source: Array<MenuItemSpec>;
  thumbnail: Array<MenuItemSpec>;
}

export function buildDetailItems({
  save,
  ids,
  batch,
  opened,
  isGif,
  isVideo,
  canDownloadVideo,
  canRemoveVideo,
  fileIndex,
  hasFiles,
  allNotes,
  canResetThumbnail,
  canViewThumbnail,
  hasUrl,
  archivable,
  canGroup,
  canSplit,
}: SaveMenuContext): DetailMenuItems {
  const post = batch ? null : splitPostKey(save);
  return {
    organization: [
      {
        label: t("findDuplicatesLabel"),
        icon: glyph(IconCopy),
        hidden: batch,
        onClick: () =>
          saveLibraryBridge.openDuplicateReview({ saveId: save.id }),
      },
      {
        label: t("mergeDuplicatesLabel"),
        icon: glyph(IconMerge),
        hidden: batch,
        onClick: () =>
          saveLibraryBridge.openDuplicateReview({ saveId: save.id }),
      },
      {
        label: t("groupSavesLabel"),
        icon: glyph(IconGroup),
        hidden: !canGroup,
        onClick: () => void groupSaves(ids),
      },
      {
        label: t("splitIntoSavesLabel"),
        icon: glyph(IconUngroup),
        hidden: !canSplit,
        shortcut: shortcutGlyphs("save.split"),
        onClick: () => splitIntoSaves(ids),
      },
      {
        label: t("showPostLabel"),
        icon: glyph(IconGroup),
        hidden: !post,
        onClick: () => {
          if (post) saveLibraryBridge.showPost(post);
        },
      },
    ],
    media: [
      {
        label: t("reanalyzeColorsLabel"),
        icon: glyph(IconMagicWand),
        hidden: batch || save.mediaType !== "image",
        onClick: () => {
          void window.pond
            .query("saves.reanalyzeColors", { id: save.id })
            .then((result) =>
              notify({
                id: "analyze-colors",
                title: result.ok
                  ? t("colorsUpdatedMessage")
                  : t("analyzeColorsFailedMessage"),
              }),
            );
        },
      },
      {
        label: t("resetLoopRangeLabel"),
        icon: glyph(IconArrowRotateAnticlockwise),
        hidden: !opened || !isGif,
        onClick: () => {
          const file = save.files[fileIndex ?? 0] ?? save.files[0];
          if (!file) return;
          const src = pondFileUrl(save.id, file.path);
          viewerMemory.setLoop(src, null);
        },
      },
      {
        label: t("setCurrentFrameAsThumbnailLabel"),
        icon: glyph(IconImagePlus),
        hidden: !opened || !isGif,
        onClick: () => {
          const file = save.files[fileIndex ?? 0] ?? save.files[0];
          if (!file) return;
          const src = pondFileUrl(save.id, file.path);
          const canvas = document.querySelector<HTMLCanvasElement>(
            `[data-gif-player] canvas[data-frame]`,
          );
          const frameIndex = Number(canvas?.getAttribute("data-frame") ?? 0);
          void window.pond
            .query("saves.setGifThumbnail", {
              id: save.id,
              src,
              frameIndex: Number.isFinite(frameIndex) ? frameIndex : 0,
            })
            .then((result) => {
              if (!result.ok) {
                notify({
                  id: "gif-thumb",
                  title: t("setCurrentFrameAsThumbnailFailedMessage"),
                });
              }
            });
        },
      },
      {
        label: t("loadSubtitlesLabel"),
        icon: glyph(IconFile),
        hidden: !isVideo,
        onClick: () => {
          void window.pond
            .query("saves.loadSubtitles", { id: save.id })
            .then((result) => {
              if (!result.ok && result.reason !== "cancelled") {
                notify({
                  id: "subtitles",
                  title: t("loadSubtitlesFailedMessage"),
                });
              }
            });
        },
      },
      {
        label: t("downloadVideoLabel"),
        icon: glyph(IconDownload),
        hidden: !canDownloadVideo,
        onClick: () => {
          void window.pond
            .query("saves.downloadVideo", { ids })
            .then((result) =>
              notify({
                id: "download-video",
                title: result.ok
                  ? downloadVideoTitle(result.queued)
                  : t("downloadVideoFailedMessage"),
              }),
            );
        },
      },
      {
        label: t("removeVideoLabel"),
        icon: glyph(IconTrash),
        variant: "destructive",
        hidden: !canRemoveVideo,
        onClick: () => {
          void window.pond.query("saves.removeVideo", { ids }).then((result) =>
            notify({
              id: "remove-video",
              title: result.ok
                ? removeVideoTitle(result.removed)
                : t("removeVideoFailedMessage"),
            }),
          );
        },
      },
      {
        label: t("refreshVideoPosterLabel"),
        icon: glyph(IconRefresh),
        hidden: batch || !isVideo,
        onClick: () => {
          void window.pond
            .query("saves.regeneratePoster", { id: save.id })
            .then((result) =>
              notify({
                id: "video-poster",
                title: result.ok
                  ? t("videoPosterRefreshedMessage")
                  : t("refreshVideoPosterFailedMessage"),
              }),
            );
        },
      },
    ],
    file: [
      {
        label: t("replaceFileLabel"),
        icon: glyph(IconFile),
        hidden: batch || !hasFiles || allNotes,
        onClick: () => {
          void window.pond
            .query("saves.replaceFile", { id: save.id })
            .then((result) => {
              if (!result.ok) {
                if (result.reason === "cancelled") return;
                notify({
                  id: "replace-file",
                  title: result.error,
                });
              }
            });
        },
      },
    ],
    source: [
      {
        label: t("refreshFromSourceLabel"),
        icon: glyph(IconRefresh),
        hidden: !hasUrl,
        shortcut: shortcutGlyphs("save.refresh"),
        onClick: () => {
          if (batch) {
            void refreshDetailsForSelection(ids);
            return;
          }
          if (save.url) void window.pond.refreshSave(save.id);
        },
      },
      {
        label: t("archiveSiteLabel"),
        icon: glyph(IconArchive),
        hidden: !archivable,
        onClick: () => {
          if (batch) void archiveSitesForSelection(ids);
          else void window.pond.archiveSite(save.id);
        },
      },
    ],
    thumbnail: [
      {
        label: t("viewThumbnailLabel"),
        icon: glyph(IconArrowsExpandDiagonal),
        hidden: !canViewThumbnail,
        onClick: () => openThumbnailViewer(save.id),
      },
      { type: "separator" },
      {
        label: t("setThumbnailFromFileLabel"),
        icon: glyph(IconImagePlus),
        hidden: batch,
        onClick: () => {
          void window.pond.query("saves.setCustomThumbnail", { id: save.id });
        },
      },
      {
        label: t("setThumbnailFromClipboardLabel"),
        icon: glyph(IconClipboardArrowIn),
        hidden: batch,
        onClick: () => {
          void window.pond
            .query("saves.setThumbnailFromClipboard", { id: save.id })
            .then((result) => {
              if (!result.ok) {
                notify({
                  id: "thumbnail-clipboard",
                  title: t("noClipboardImageMessage"),
                });
              }
            });
        },
      },
      {
        label: t("resetThumbnailLabel"),
        icon: glyph(IconImageMinus),
        variant: "destructive",
        hidden: batch || !canResetThumbnail,
        onClick: () => {
          void window.pond.query("saves.removeCustomThumbnail", {
            id: save.id,
          });
        },
      },
      {
        type: "submenu",
        label: t("thumbnailBackgroundLabel"),
        icon: glyph(IconGrid),
        hidden: opened || batch,
        items: buildThumbnailBackgroundItems(),
      },
    ],
  };
}
