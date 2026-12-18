import {
  IconBulletList,
  IconGrid,
  IconGridLayoutCols,
  IconGridLayoutRows,
} from "@pond/icons";
import { messages } from "@shared/i18n";
import type { ReactNode } from "react";
import type { SortKey } from "@/features/library/hooks/use-view";
import type { LayoutValue } from "@/features/library/lib/view-prefs";
import type { ItemInfoField } from "@/features/saves";

const t = messages("libraryMenus");

export type CardDetail = "name" | "info" | "extension" | "source" | "count";
export type Quality = "fast" | "balanced" | "quality";
export type Fit = "fit" | "fill";
export interface Option<Value extends string> {
  value: Value;
  label: string;
}

export const LAYOUTS: Array<Option<LayoutValue> & { icon: ReactNode }> = [
  {
    value: "waterfall",
    label: t("viewLayoutWaterfallLabel"),
    icon: <IconGridLayoutCols size={16} />,
  },
  {
    value: "grid",
    label: t("viewLayoutGridLabel"),
    icon: <IconGrid size={16} />,
  },
  {
    value: "justified",
    label: t("viewLayoutJustifiedLabel"),
    icon: <IconGridLayoutRows size={16} />,
  },
  {
    value: "list",
    label: t("viewLayoutListLabel"),
    icon: <IconBulletList size={16} />,
  },
];

export const DETAILS: Array<Option<CardDetail>> = [
  { value: "name", label: t("viewDetailNameLabel") },
  { value: "info", label: t("viewDetailInfoLabel") },
  { value: "extension", label: t("viewDetailExtensionLabel") },
  { value: "source", label: t("viewDetailSourceLabel") },
  { value: "count", label: t("viewDetailFileCountLabel") },
];

export const INFO_FIELDS: Array<Option<ItemInfoField>> = [
  { value: "dimensions", label: t("viewInfoDimensionsLabel") },
  { value: "fileSize", label: t("viewInfoFileSizeLabel") },
  { value: "tags", label: t("viewInfoTagsLabel") },
  { value: "rating", label: t("viewInfoRatingLabel") },
  { value: "modified", label: t("viewInfoModifiedLabel") },
  { value: "created", label: t("viewInfoCreatedLabel") },
  { value: "published", label: t("viewInfoPublishedLabel") },
];

export const QUALITIES: Array<Option<Quality>> = [
  { value: "fast", label: t("viewQualitySpeedLabel") },
  { value: "balanced", label: t("viewQualityBalancedLabel") },
  { value: "quality", label: t("viewQualityQualityLabel") },
];

export const FITS: Array<Option<Fit>> = [
  { value: "fit", label: t("viewFitFitLabel") },
  { value: "fill", label: t("viewFitFillLabel") },
];

export const SORTS: Array<Option<SortKey>> = [
  { value: "random", label: t("viewSortRandomLabel") },
  { value: "savedAt", label: t("viewSortSavedLabel") },
  { value: "createdAt", label: t("viewSortAddedLabel") },
  { value: "editedAt", label: t("viewSortEditedLabel") },
  { value: "publishedAt", label: t("viewSortPublishedLabel") },
  { value: "title", label: t("viewSortTitleLabel") },
  { value: "type", label: t("viewSortTypeLabel") },
  { value: "creator", label: t("viewSortCreatorLabel") },
  { value: "source", label: t("viewSortSourceLabel") },
  { value: "tagName", label: t("viewSortFirstTagLabel") },
  { value: "tagCount", label: t("viewSortTagCountLabel") },
  { value: "rating", label: t("viewSortRatingLabel") },
  { value: "duration", label: t("viewSortDurationLabel") },
  { value: "width", label: t("viewSortWidthLabel") },
  { value: "height", label: t("viewSortHeightLabel") },
  { value: "dimensions", label: t("viewSortDimensionsLabel") },
  { value: "aspectRatio", label: t("viewSortAspectRatioLabel") },
  { value: "fileSize", label: t("viewSortSizeLabel") },
  { value: "fileCount", label: t("viewSortCountLabel") },
];

/** Only a Folder has an order of its own to keep. */
export const FOLDER_SORTS: Array<Option<SortKey>> = [
  { value: "manual", label: t("viewSortCustomLabel") },
  ...SORTS,
];

export const SIZE_MIN = 80;
export const SIZE_MAX = 360;
export const GAP_MAX = 48;

export interface Preset extends Option<string> {
  layout: LayoutValue;
  /** List rows ignore size and gap, so list presets leave them alone. */
  size?: number;
  gap?: number;
  rounding: number;
  fit: Fit;
  details: Record<CardDetail, boolean>;
  infoField?: ItemInfoField;
}

const BARE = {
  name: false,
  info: false,
  extension: false,
  source: false,
  count: false,
} satisfies Record<CardDetail, boolean>;

export const PRESETS: Array<Preset> = [
  {
    value: "calm",
    label: t("viewPresetCalmLabel"),
    layout: "grid",
    size: 200,
    gap: 24,
    rounding: 8,
    fit: "fill",
    details: { ...BARE, name: true },
  },
  {
    value: "moodboard",
    label: t("viewPresetMoodboardLabel"),
    layout: "waterfall",
    size: 220,
    gap: 12,
    rounding: 6,
    fit: "fit",
    details: BARE,
  },
  {
    value: "gallery",
    label: t("viewPresetGalleryLabel"),
    layout: "justified",
    size: 240,
    gap: 4,
    rounding: 0,
    fit: "fit",
    details: BARE,
  },
  {
    value: "dense",
    label: t("viewPresetDenseLabel"),
    layout: "grid",
    size: 110,
    gap: 6,
    rounding: 2,
    fit: "fill",
    details: BARE,
  },
  {
    value: "catalog",
    label: t("viewPresetCatalogLabel"),
    layout: "grid",
    size: 180,
    gap: 16,
    rounding: 6,
    fit: "fit",
    details: { ...BARE, name: true, info: true, extension: true },
    infoField: "dimensions",
  },
  {
    value: "inventory",
    label: t("viewPresetInventoryLabel"),
    layout: "list",
    rounding: 4,
    fit: "fit",
    details: {
      name: true,
      info: true,
      extension: true,
      source: true,
      count: true,
    },
    infoField: "fileSize",
  },
];
