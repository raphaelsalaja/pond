import { COLOR_PRESETS } from "@pond/schema/filters/color";
import { FIELD_IDS, FIELD_META } from "@pond/schema/filters/meta";
import { filters } from "@shared/i18n/en/filters";
import type { Message } from "@shared/i18n/types";
import { describe, expect, it } from "vitest";
import {
  COLOR_LABEL_KEYS,
  DATE_FIELD_LABEL_KEYS,
  DATE_PRESET_LABEL_KEYS,
  FIELD_LABEL_KEYS,
  PRESET_LABEL_KEYS,
} from "./field-labels";
import { DATE_PRESETS } from "./lib/syntax";

const ENGLISH: Readonly<Record<string, Message>> = filters;

/** Brand names show as written in every language. */
const BRAND_PRESETS = new Set([
  "importedFrom:eagle",
  "importedFrom:mymind",
  "importedFrom:zotero",
  "importedFrom:iphone",
]);

function english(key: string | undefined): Message | undefined {
  return key === undefined ? undefined : ENGLISH[key];
}

describe("filter labels", () => {
  it("gives every field a message that reads as its English label", () => {
    const offenders = FIELD_IDS.filter(
      (field) => english(FIELD_LABEL_KEYS[field]) !== FIELD_META[field].label,
    );
    expect(offenders).toEqual([]);
  });

  it("gives every date field a short name without Date", () => {
    const offenders = FIELD_IDS.filter(
      (field) => FIELD_META[field].type === "date",
    ).filter(
      (field) =>
        english(DATE_FIELD_LABEL_KEYS[field]) !==
        FIELD_META[field].label.replace(/^Date\s+/i, ""),
    );
    expect(offenders).toEqual([]);
  });

  it("gives every worded preset a message that reads as its English label", () => {
    const offenders = FIELD_IDS.flatMap((field) =>
      (FIELD_META[field].presets ?? [])
        .filter((preset) => /\p{L}/u.test(preset.label))
        .filter((preset) => !BRAND_PRESETS.has(`${field}:${preset.id}`))
        .filter(
          (preset) =>
            english(PRESET_LABEL_KEYS[field]?.[preset.id]) !== preset.label,
        )
        .map((preset) => `${field}:${preset.id}`),
    );
    expect(offenders).toEqual([]);
  });

  it("gives every color preset a message that reads as its English name", () => {
    const offenders = COLOR_PRESETS.filter(
      (preset) =>
        english(COLOR_LABEL_KEYS.get(preset.hex.toLowerCase())) !==
        preset.label,
    ).map((preset) => preset.label);
    expect(offenders).toEqual([]);
  });

  it("gives every date preset a message that reads as its English label", () => {
    const offenders = DATE_PRESETS.filter(
      (preset) =>
        english(DATE_PRESET_LABEL_KEYS.get(preset.slug)) !== preset.label,
    ).map((preset) => preset.slug);
    expect(offenders).toEqual([]);
  });
});
