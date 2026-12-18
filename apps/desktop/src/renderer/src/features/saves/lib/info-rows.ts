import { FILE_DATE_ORIGINS } from "@pond/schema/import-origin";
import { normalizeListKinds } from "@pond/schema/list-kinds";
import { messages } from "@shared/i18n";
import {
  deriveTypeLabel,
  pickPrimaryFile,
} from "@/features/saves/lib/media/units";
import type { Save } from "@/features/saves/types";
import { dateFieldLabel, fieldLabel } from "@/features/search/field-labels";
import { listKindLabel } from "@/features/sources/list-kind";
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatTimestampLine,
} from "@/shared/lib/format";
import { prettifyType } from "./presentation";

const t = messages("saveDetails");

interface PaneRow {
  id: string;
  label: string;
  value: string;
}

export function collectInfoRows(save: Save): Array<PaneRow> {
  const out: Array<PaneRow> = [];

  const primary = pickPrimaryFile(save);
  const type = deriveTypeLabel(primary, save);
  if (type) {
    out.push({
      id: "type",
      label: fieldLabel("type"),
      value: prettifyType(type),
    });
  }

  const kinds = normalizeListKinds(save.listKinds);
  if (kinds.length) {
    out.push({
      id: "list",
      label: fieldLabel("list"),
      value: kinds.map((kind) => listKindLabel(save.source, kind)).join(", "),
    });
  }

  const capture = save.rawJson?.capture;
  const ytdlp = save.rawJson?.ytdlp;

  const durationSec =
    capture?.duration ??
    capture?.media.find((m) => m.type === "video")?.durationSec ??
    ytdlp?.duration ??
    null;
  if (durationSec && Number.isFinite(durationSec)) {
    out.push({
      id: "duration",
      label: fieldLabel("duration"),
      value: formatDuration(durationSec),
    });
  }

  const metrics = capture?.metrics ?? {};
  const views = metrics.views ?? metrics.plays ?? ytdlp?.view_count ?? null;
  if (views !== null && views !== undefined) {
    out.push({
      id: "views",
      label: t("rowViewsLabel"),
      value: formatCount(views),
    });
  }

  const likes = metrics.likes ?? ytdlp?.like_count ?? null;
  if (likes !== null && likes !== undefined) {
    out.push({
      id: "likes",
      label: t("rowLikesLabel"),
      value: formatCount(likes),
    });
  }

  const comments =
    metrics.comments ?? metrics.replies ?? ytdlp?.comment_count ?? null;
  if (comments !== null && comments !== undefined) {
    out.push({
      id: "comments",
      label: t("rowCommentsLabel"),
      value: formatCount(comments),
    });
  }

  if (metrics.retweets !== null && metrics.retweets !== undefined) {
    out.push({
      id: "retweets",
      label: t("rowRepostsLabel"),
      value: formatCount(metrics.retweets),
    });
  }

  if (metrics.quotes !== null && metrics.quotes !== undefined) {
    out.push({
      id: "quotes",
      label: t("rowQuotesLabel"),
      value: formatCount(metrics.quotes),
    });
  }

  const bookmarks = metrics.bookmarks ?? metrics.saves ?? null;
  if (bookmarks !== null && bookmarks !== undefined) {
    out.push({
      id: "bookmarks",
      label: t("rowBookmarksLabel"),
      value: formatCount(bookmarks),
    });
  }

  if (metrics.shares !== null && metrics.shares !== undefined) {
    out.push({
      id: "shares",
      label: t("rowSharesLabel"),
      value: formatCount(metrics.shares),
    });
  }

  if (save.width && save.height) {
    out.push({
      id: "dimensions",
      label: fieldLabel("width"),
      value: `${save.width} × ${save.height}`,
    });
  }

  if (save.fileSize) {
    out.push({
      id: "size",
      label: fieldLabel("fileSize"),
      value: formatBytes(save.fileSize),
    });
  }

  if (save.container) {
    out.push({
      id: "container",
      label: t("rowContainerLabel"),
      value: save.container,
    });
  }
  if (save.videoCodec) {
    out.push({
      id: "videoCodec",
      label: t("rowVideoCodecLabel"),
      value: save.videoCodec,
    });
  }
  if (save.audioCodec) {
    out.push({
      id: "audioCodec",
      label: t("rowAudioCodecLabel"),
      value: save.audioCodec,
    });
  }
  if (save.bitrate) {
    out.push({
      id: "bitrate",
      label: t("rowBitrateLabel"),
      value: `${Math.round(save.bitrate / 1000)} kbps`,
    });
  }
  if (save.colorSpace) {
    out.push({
      id: "colorSpace",
      label: t("rowColorSpaceLabel"),
      value: save.colorSpace,
    });
  }
  if (save.cameraMake) {
    out.push({
      id: "cameraMake",
      label: t("rowMakeLabel"),
      value: save.cameraMake,
    });
  }
  if (save.cameraModel) {
    out.push({
      id: "cameraModel",
      label: t("rowCameraLabel"),
      value: save.cameraModel,
    });
  }
  if (save.lensModel) {
    out.push({
      id: "lensModel",
      label: fieldLabel("lensModel"),
      value: save.lensModel,
    });
  }
  if (save.focalLength) {
    out.push({
      id: "focalLength",
      label: fieldLabel("focalLength"),
      value: `${save.focalLength} mm`,
    });
  }
  if (save.aperture) {
    out.push({
      id: "aperture",
      label: fieldLabel("aperture"),
      value: `ƒ/${save.aperture}`,
    });
  }
  if (save.exposureTime) {
    out.push({
      id: "exposureTime",
      label: t("rowExposureLabel"),
      value: `${save.exposureTime} s`,
    });
  }
  if (save.iso) {
    out.push({ id: "iso", label: fieldLabel("iso"), value: String(save.iso) });
  }
  if (save.takenAt) {
    out.push({
      id: "taken",
      label: dateFieldLabel("takenAt"),
      value: formatTimestampLine(save.takenAt),
    });
  }

  if (capture?.publishedAt) {
    out.push({
      id: "published",
      label: dateFieldLabel("publishedAt"),
      value: formatTimestampLine(capture.publishedAt),
    });
  } else if (save.publishedAt) {
    out.push({
      id: "published",
      label:
        save.importedFrom && FILE_DATE_ORIGINS.has(save.importedFrom)
          ? t("rowCreatedLabel")
          : dateFieldLabel("publishedAt"),
      value: formatTimestampLine(save.publishedAt),
    });
  }

  if (save.savedAt) {
    out.push({
      id: "imported",
      label: t("rowImportedLabel"),
      value: formatTimestampLine(save.savedAt),
    });
  }

  if (save.createdAt) {
    out.push({
      id: "modified",
      label: dateFieldLabel("modifiedAt"),
      value: formatTimestampLine(save.createdAt),
    });
  }

  return out;
}
