import { FIELD_META } from "@pond/schema/filters/meta";
import { isPredicateList } from "@pond/schema/filters/types";
import type {
  ComparatorId,
  FieldId,
  Predicate,
  PredicateValue,
} from "@pond/schema/filters/types";
import { messages } from "@shared/i18n";
import { dateFieldLabel } from "@/features/search/field-labels";
import { describePredicate } from "@/features/search/query";
import { formatNumber } from "@/shared/lib/format";
import { systemLocale } from "@/shared/lib/system-locale";
import type { FilterOption } from "./options";
import { isFilterSelected } from "./selection";

const t = messages("libraryMenus");

export function emptyChoiceLabel(field: FieldId): string {
  if (field === "tags") return t("filterUntaggedLabel");
  if (field === "folder") return t("filterNoFolderLabel");
  if (field === "format") return t("filterNoFormatLabel");
  return t("filterNoListLabel");
}

const COMPARATOR_SYMBOLS = new Map<ComparatorId, string>([
  ["gte", "≥"],
  ["gt", ">"],
  ["lte", "≤"],
  ["lt", "<"],
  ["neq", "≠"],
]);

type DateComparatorKey =
  | "filterDateSince"
  | "filterDateAfter"
  | "filterDateUntil"
  | "filterDateBefore"
  | "filterDateOn";

const DATE_COMPARATORS = new Map<ComparatorId, DateComparatorKey>([
  ["gte", "filterDateSince"],
  ["gt", "filterDateAfter"],
  ["lte", "filterDateUntil"],
  ["lt", "filterDateBefore"],
  ["eq", "filterDateOn"],
]);

const NOUNS = new Map<
  FieldId,
  {
    count: "filterStarCount" | "filterFileCount";
    range: "filterStarRange" | "filterFileRange";
  }
>([
  ["rating", { count: "filterStarCount", range: "filterStarRange" }],
  ["fileCount", { count: "filterFileCount", range: "filterFileRange" }],
]);

const SUFFIXES = new Map<FieldId, string>([
  ["width", "px"],
  ["height", "px"],
  ["bpm", " BPM"],
  ["focalLength", "mm"],
]);

const PREFIXES = new Map<FieldId, string>([
  ["aperture", "ƒ/"],
  ["iso", "ISO "],
]);

const DURATION_UNITS = new Map<
  string,
  "filterPastDays" | "filterPastWeeks" | "filterPastMonths" | "filterPastYears"
>([
  ["D", "filterPastDays"],
  ["W", "filterPastWeeks"],
  ["M", "filterPastMonths"],
  ["Y", "filterPastYears"],
]);

const integer = new Intl.NumberFormat("en-US");
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const calendar = new Intl.DateTimeFormat(systemLocale, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function bytes(value: number): string {
  for (const [unit, size] of [
    ["TB", 1e12],
    ["GB", 1e9],
    ["MB", 1e6],
    ["KB", 1e3],
  ] as const) {
    if (value >= size) return `${decimal.format(value / size)} ${unit}`;
  }
  return `${integer.format(value)} B`;
}

function seconds(value: number): string {
  if (value !== 0 && value % 3600 === 0) return `${value / 3600}h`;
  if (value !== 0 && value % 60 === 0) return `${value / 60}min`;
  return `${value}s`;
}

function bare(field: FieldId, value: number): string {
  if (field === "fileSize") return bytes(value);
  if (field === "duration") return seconds(value);
  return `${PREFIXES.get(field) ?? ""}${integer.format(value)}${SUFFIXES.get(field) ?? ""}`;
}

function quantity(field: FieldId, value: number): string {
  if (field === "rating" && value === 0) return t("filterUnratedLabel");
  const noun = NOUNS.get(field);
  if (!noun) return bare(field, value);
  return t(noun.count, { count: value, number: formatNumber(value) });
}

function numberSummary(rule: Predicate): string {
  const { field, operator, value } = rule;
  if (operator === "between" && Array.isArray(value)) {
    const [low, high] = value.map(Number);
    const noun = NOUNS.get(field);
    return noun
      ? t(noun.range, {
          low: integer.format(low ?? 0),
          high: integer.format(high ?? 0),
        })
      : `${bare(field, low ?? 0)}–${bare(field, high ?? 0)}`;
  }
  const symbol = COMPARATOR_SYMBOLS.get(operator);
  const text = quantity(field, Number(value));
  return symbol ? `${symbol} ${text}` : text;
}

function dateText(value: PredicateValue | undefined): string {
  const text = String(value ?? "");
  const relative = /^-P(\d+)([DWMY])$/i.exec(text);
  const unit = DURATION_UNITS.get(relative?.[2]?.toUpperCase() ?? "");
  if (relative && unit) {
    return t(unit, { count: Number(relative[1]) });
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    : new Date(text);
  return Number.isNaN(date.getTime()) ? text : calendar.format(date);
}

function dateSummary(rule: Predicate, exact: string | undefined): string {
  const name = dateFieldLabel(rule.field);
  if (exact) return t("filterDateValue", { field: name, date: exact });
  const { operator, value } = rule;
  if (operator === "between" && isPredicateList(value)) {
    const from = dateText(value[0]);
    const to = dateText(value[1]);
    return from === to
      ? t("filterDateOn", { field: name, date: from })
      : t("filterDateRange", { field: name, from, to });
  }
  if (operator === "gte" && /^-P/i.test(String(value))) {
    return t("filterDateValue", { field: name, date: dateText(value) });
  }
  const comparator = DATE_COMPARATORS.get(operator);
  return t(comparator ?? "filterDateValue", {
    field: name,
    date: dateText(value),
  });
}

function optionLabel(option: FilterOption): string {
  return option.shortLabel ?? option.label;
}

export function filterSummary(
  rules: ReadonlyArray<Predicate>,
  options: ReadonlyArray<FilterOption>,
): string {
  return rules
    .map((rule) => {
      if (rule.negate) {
        return t("filterNot", {
          summary: filterSummary([{ ...rule, negate: false }], options),
        });
      }
      const type = FIELD_META[rule.field].type;
      const exact = options.find(
        (option) =>
          rule.operator === option.predicate.operator &&
          JSON.stringify(rule.value) === JSON.stringify(option.predicate.value),
      );
      if (type === "date") return dateSummary(rule, exact?.label);
      if (exact) return optionLabel(exact);
      if (rule.operator === "empty") return emptyChoiceLabel(rule.field);
      if (rule.operator === "contains") return `“${String(rule.value)}”`;
      if (type === "number") return numberSummary(rule);
      if (type === "enum" || type === "stringArray") {
        const values = isPredicateList(rule.value) ? rule.value : [rule.value];
        const label = values
          .map((value) => {
            const candidate = { ...rule, operator: "eq" as const, value };
            const option = options.find((choice) =>
              isFilterSelected([candidate], choice.predicate),
            );
            if (option) return optionLabel(option);
            return rule.field === "format"
              ? String(value).toUpperCase()
              : String(value);
          })
          .join(t("filterValueSeparator"));
        return ["neq", "nin", "none"].includes(rule.operator)
          ? t("filterNot", { summary: label })
          : rule.operator === "every"
            ? t("filterAll", { values: label })
            : label;
      }
      return describePredicate(rule).label;
    })
    .join(" · ");
}
