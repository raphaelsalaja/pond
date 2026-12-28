import type { FieldId } from "@pond/schema/filters/types";
import { messages } from "@shared/i18n";
import type { filters } from "@shared/i18n/en/filters";

/**
 * The names filters show, in the interface language. `@pond/schema` keeps the English labels
 * that other packages read; the search syntax keeps matching those English words.
 */
const t = messages("filters");

type Catalog = typeof filters;

const orientationField = "shape";

/** Messages with no placeholder: a field, option or color name. */
type NameKey = {
  [Key in keyof Catalog]: Catalog[Key] extends `${string}{${string}}${string}`
    ? never
    : Key;
}[keyof Catalog];

export const FIELD_LABEL_KEYS = {
  title: "fieldTitleLabel",
  tags: "fieldTagsLabel",
  folder: "fieldFolderLabel",
  list: "fieldListLabel",
  source: "fieldSourceLabel",
  post: "fieldPostLabel",
  importedFrom: "fieldImportedFromLabel",
  inbox: "fieldInboxLabel",
  type: "fieldTypeLabel",
  format: "fieldFormatLabel",
  fileCount: "fieldFileCountLabel",
  duration: "fieldDurationLabel",
  [orientationField]: "fieldOrientationLabel",
  aspect: "fieldAspectLabel",
  creator: "fieldCreatorLabel",
  account: "fieldAccountLabel",
  description: "fieldDescriptionLabel",
  note: "fieldNoteLabel",
  caption: "fieldCaptionLabel",
  transcript: "fieldTranscriptLabel",
  sensitiveContent: "fieldSensitiveContentLabel",
  color: "fieldColorLabel",
  savedAt: "fieldSavedAtLabel",
  publishedAt: "fieldPublishedAtLabel",
  modifiedAt: "fieldModifiedAtLabel",
  rating: "fieldRatingLabel",
  favorite: "fieldFavoriteLabel",
  fileSize: "fieldFileSizeLabel",
  width: "fieldWidthLabel",
  height: "fieldHeightLabel",
  url: "fieldUrlLabel",
  fontFamily: "fieldFontFamilyLabel",
  fontActivated: "fieldFontActivatedLabel",
  bpm: "fieldBpmLabel",
  cameraMake: "fieldCameraMakeLabel",
  cameraModel: "fieldCameraModelLabel",
  lensModel: "fieldLensModelLabel",
  focalLength: "fieldFocalLengthLabel",
  aperture: "fieldApertureLabel",
  iso: "fieldIsoLabel",
  takenAt: "fieldTakenAtLabel",
} as const satisfies Record<FieldId, NameKey>;

/** Date fields drop "Date" where a calendar icon or the value already says it. */
export const DATE_FIELD_LABEL_KEYS: Partial<Record<FieldId, NameKey>> = {
  savedAt: "fieldSavedAtShortLabel",
  publishedAt: "fieldPublishedAtShortLabel",
  modifiedAt: "fieldModifiedAtShortLabel",
  takenAt: "fieldTakenAtShortLabel",
};

/** Keyed by field, then by preset id. Ratios and brand names have none and show as written. */
export const PRESET_LABEL_KEYS: Partial<
  Record<FieldId, Readonly<Record<string, NameKey>>>
> = {
  type: {
    image: "typeImageOption",
    video: "typeVideoOption",
    audio: "typeAudioOption",
    document: "typeDocumentOption",
    font: "typeFontOption",
    file: "typeFileOption",
    link: "typeLinkOption",
    product: "typeProductOption",
    text: "typeTextOption",
  },
  [orientationField]: {
    square: "orientationSquareOption",
    landscape: "orientationLandscapeOption",
    portrait: "orientationPortraitOption",
    "panoramic-landscape": "orientationPanoramicLandscapeOption",
    "panoramic-portrait": "orientationPanoramicPortraitOption",
  },
  duration: {
    short: "durationShortOption",
    medium: "durationMediumOption",
    long: "durationLongOption",
    longer: "durationLongerOption",
  },
  fileSize: {
    small: "fileSizeSmallOption",
    medium: "fileSizeMediumOption",
    large: "fileSizeLargeOption",
  },
  favorite: {
    favorite: "favoriteYesOption",
    "not-favorite": "favoriteNoOption",
  },
  rating: {
    unrated: "ratingUnratedOption",
    "1": "ratingOneOption",
    "2": "ratingTwoOption",
    "3": "ratingThreeOption",
    "4": "ratingFourOption",
    "5": "ratingFiveOption",
  },
  sensitiveContent: {
    "not-sensitive": "sensitiveNotSensitiveOption",
    "possible-sensitive": "sensitivePossibleOption",
    "likely-sensitive": "sensitiveLikelyOption",
    "not-checked": "sensitiveNotCheckedOption",
  },
  importedFrom: {
    bookmarks: "importedFromBookmarksOption",
    "data-export": "importedFromDataExportOption",
    "pond-package": "importedFromPondPackageOption",
    files: "importedFromFilesOption",
    clipboard: "importedFromClipboardOption",
    "watched-folder": "importedFromWatchedFolderOption",
  },
  inbox: {
    review: "inboxReviewOption",
    snoozed: "inboxSnoozedOption",
    processed: "inboxProcessedOption",
  },
  list: {
    liked: "listLikedOption",
    saved: "listSavedOption",
    subscription: "listSubscriptionOption",
  },
};

/** Keyed by the preset's hex, which stays the same in every language. */
export const COLOR_LABEL_KEYS = new Map<string, NameKey>([
  ["#111111", "colorBlackLabel"],
  ["#ffffff", "colorWhiteLabel"],
  ["#9e9e9e", "colorGrayLabel"],
  ["#a48057", "colorBrownLabel"],
  ["#fc85b3", "colorPinkLabel"],
  ["#ff2727", "colorRedLabel"],
  ["#ffa34b", "colorOrangeLabel"],
  ["#ffd534", "colorYellowLabel"],
  ["#47c595", "colorGreenLabel"],
  ["#51c4c4", "colorTealLabel"],
  ["#2b76e7", "colorBlueLabel"],
  ["#6d50ed", "colorPurpleLabel"],
]);

/** Keyed by the date preset's slug, which the search syntax reads. */
export const DATE_PRESET_LABEL_KEYS = new Map<string, NameKey>([
  ["today", "dateTodayLabel"],
  ["past-3-days", "datePast3DaysLabel"],
  ["past-week", "datePastWeekLabel"],
  ["past-month", "datePastMonthLabel"],
  ["past-3-months", "datePast3MonthsLabel"],
  ["past-year", "datePastYearLabel"],
]);

export function fieldLabel(field: FieldId): string {
  return t(FIELD_LABEL_KEYS[field]);
}

/** "Saved" for "Date Saved"; other fields keep their full name. */
export function dateFieldLabel(field: FieldId): string {
  const key = DATE_FIELD_LABEL_KEYS[field];
  return key ? t(key) : fieldLabel(field);
}

export function presetLabel(
  field: FieldId,
  preset: { id: string; label: string },
): string {
  const key = PRESET_LABEL_KEYS[field]?.[preset.id];
  return key ? t(key) : preset.label;
}

export function colorPresetLabel(preset: {
  label: string;
  hex: string;
}): string {
  const key = COLOR_LABEL_KEYS.get(preset.hex.toLowerCase());
  return key ? t(key) : preset.label;
}

export function datePresetLabel(preset: {
  slug: string;
  label: string;
}): string {
  const key = DATE_PRESET_LABEL_KEYS.get(preset.slug);
  return key ? t(key) : preset.label;
}
