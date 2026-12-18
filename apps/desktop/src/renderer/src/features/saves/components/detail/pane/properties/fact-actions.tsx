import { IconCopy, IconMagnifier, IconXmark } from "@pond/icons";
import {
  aspectFromDims,
  orientationFromDims,
} from "@pond/schema/filters/fields";
import { FIELD_META } from "@pond/schema/filters/meta";
import type { FieldId, Predicate } from "@pond/schema/filters/types";
import { webTypeKey } from "@pond/schema/media-type";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import log from "electron-log/renderer";
import { copyId, copyValue } from "@/features/saves/lib/actions";
import { saveLibraryBridge } from "@/features/saves/lib/library-bridge";
import { pickPrimaryFile } from "@/features/saves/lib/media/units";
import type { Save } from "@/features/saves/types";
import { presetLabel as translatedPresetLabel } from "@/features/search/field-labels";

const t = messages("saveMenu");

export interface FactAction {
  label: string;
  run: () => void;
}

const MB = 1_000_000;

type SaveTime = Save["savedAt"] | Save["takenAt"];

interface DateField {
  field: FieldId;
  label: (date: string) => string;
  at: (save: Save) => SaveTime;
}

const DATE_FIELDS = new Map<string, DateField>([
  [
    "imported",
    {
      field: "savedAt",
      label: (date) => t("factShowSavesFromDateLabel", { date }),
      at: (save) => save.savedAt,
    },
  ],
  [
    "modified",
    {
      field: "modifiedAt",
      label: (date) => t("factShowSavesModifiedDateLabel", { date }),
      at: (save) => save.createdAt ?? save.savedAt,
    },
  ],
  [
    "taken",
    {
      field: "takenAt",
      label: (date) => t("factShowSavesTakenDateLabel", { date }),
      at: (save) => save.takenAt,
    },
  ],
]);

function findPreset(field: FieldId, value: string) {
  return FIELD_META[field].presets?.find((preset) => preset.value === value);
}

function extensionOf(path: string | undefined): string | null {
  const name = path?.split(/[\\/]/).at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1
    ? name.slice(dot + 1).toLowerCase()
    : null;
}

function dayRange(value: SaveTime): [number, number] | null {
  if (value === null || value === undefined) {
    return null;
  }
  const start = new Date(value);
  if (Number.isNaN(start.getTime())) return null;
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return [start.getTime(), end.getTime() - 1];
}

/** Library filters a fact can open, most specific first. */
export function factFilters(
  fact: { id: string; value: string; display: string },
  save: Save,
  showMatching: (predicate: Predicate) => void = (predicate) =>
    saveLibraryBridge.showMatching(predicate),
): Array<FactAction> {
  const show = (label: string, predicate: Predicate): FactAction => ({
    label,
    run: () => showMatching(predicate),
  });
  switch (fact.id) {
    case "type": {
      const out: Array<FactAction> = [];
      const extension = extensionOf(pickPrimaryFile(save)?.path);
      if (extension) {
        out.push(
          show(t("factShowFormatSavesLabel", { format: fact.value }), {
            field: "format",
            operator: "some",
            value: [extension],
          }),
        );
      }
      const type =
        save.source === "web"
          ? webTypeKey(save)
          : (save.mediaType ?? "").toLowerCase();
      const typePreset = findPreset("type", type);
      if (typePreset && typePreset.label !== fact.value) {
        out.push(
          show(
            t("factShowTypeSavesLabel", {
              type: translatedPresetLabel("type", typePreset),
            }),
            {
              field: "type",
              operator: "eq",
              value: type,
            },
          ),
        );
      }
      return out;
    }
    case "dimensions": {
      const out: Array<FactAction> = [];
      const orientation = orientationFromDims(save.width, save.height);
      const orientationPreset = orientation
        ? findPreset("shape", orientation)
        : undefined;
      if (orientation && orientationPreset) {
        out.push(
          show(
            t("factShowOrientationSavesLabel", {
              orientation: translatedPresetLabel("shape", orientationPreset),
            }),
            {
              field: "shape",
              operator: "eq",
              value: orientation,
            },
          ),
        );
      }
      const aspect = aspectFromDims(save.width, save.height);
      if (aspect) {
        out.push(
          show(t("factShowAspectSavesLabel", { aspect }), {
            field: "aspect",
            operator: "eq",
            value: aspect,
          }),
        );
      }
      return out;
    }
    case "size": {
      const size =
        save.fileSize ?? save.files.reduce((sum, file) => sum + file.size, 0);
      if (!size) {
        return [];
      }
      if (size < MB) {
        return [
          show(t("factShowSavesUnder1MbLabel"), {
            field: "fileSize",
            operator: "lt",
            value: MB,
          }),
        ];
      }
      if (size < 10 * MB) {
        return [
          show(t("factShowSavesUnder10MbLabel"), {
            field: "fileSize",
            operator: "lt",
            value: 10 * MB,
          }),
        ];
      }
      return [
        show(t("factShowSavesOver10MbLabel"), {
          field: "fileSize",
          operator: "gte",
          value: 10 * MB,
        }),
      ];
    }
    default: {
      const date = DATE_FIELDS.get(fact.id);
      const range = date ? dayRange(date.at(save)) : null;
      if (!date || !range) return [];
      return [
        show(date.label(fact.display), {
          field: date.field,
          operator: "between",
          value: range,
        }),
      ];
    }
  }
}

export function ratingMenu(
  rating: number,
  setRating: (rating: number) => void,
): Array<MenuItemSpec> {
  return [
    {
      label: rating
        ? t("factShowRatingSavesLabel", { rating })
        : t("factShowUnratedSavesLabel"),
      icon: <IconMagnifier />,
      onClick: () =>
        saveLibraryBridge.showMatching({
          field: "rating",
          operator: "eq",
          value: rating,
        }),
    },
    { type: "separator" },
    {
      label: t("factClearRatingLabel"),
      icon: <IconXmark />,
      disabled: rating === 0,
      onClick: () => setRating(0),
    },
  ];
}

export function copyFact(label: string, value: string): void {
  void (label === "ID" ? copyId(value) : copyValue(label, value)).catch(
    (cause: unknown) => {
      log.warn(`[pond detail] copying ${label} failed`, cause);
    },
  );
}

export function factMenu(
  label: string,
  value: string,
  filters: ReadonlyArray<FactAction>,
): Array<MenuItemSpec> {
  return [
    ...filters.map((filter) => ({
      label: filter.label,
      icon: <IconMagnifier />,
      onClick: filter.run,
    })),
    ...(filters.length > 0 ? [{ type: "separator" as const }] : []),
    {
      label: t("factCopyLabel", { label }),
      icon: <IconCopy />,
      onClick: () => copyFact(label, value),
    },
  ];
}
