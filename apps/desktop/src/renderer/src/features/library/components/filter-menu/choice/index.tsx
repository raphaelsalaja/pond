import { IconFolderBan, IconTagSlash } from "@pond/icons";
import type { IconComponent } from "@pond/icons/types";
import { FIELD_META } from "@pond/schema/filters/meta";
import { isPredicateList } from "@pond/schema/filters/types";
import type {
  FieldId,
  Predicate,
  PredicateValue,
} from "@pond/schema/filters/types";
import { Menu } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useState } from "react";
import { fieldLabel } from "@/features/search/field-labels";
import { FIELD_ICONS } from "@/features/search/query";
import { formatNumber } from "@/shared/lib/format";
import { choiceIsSearchable } from "../layout";
import type { FilterOption } from "../options";
import { isChoiceSelected } from "../selection";
import { emptyChoiceLabel } from "../summary";
import { useChoiceCounts } from "../use-choice-counts";
import { EmptyChoice } from "./empty";
import { ChoiceOption } from "./option";
import styles from "./styles.module.css";

const t = messages("libraryMenus");

type UnusedKey =
  | "filterUnusedTags"
  | "filterUnusedFolders"
  | "filterUnusedLists"
  | "filterUnusedFormats"
  | "filterUnusedSources"
  | "filterUnusedCreators"
  | "filterUnusedAccounts"
  | "filterUnusedOptions";

const UNUSED = new Map<FieldId, UnusedKey>([
  ["tags", "filterUnusedTags"],
  ["folder", "filterUnusedFolders"],
  ["list", "filterUnusedLists"],
  ["format", "filterUnusedFormats"],
  ["source", "filterUnusedSources"],
  ["creator", "filterUnusedCreators"],
  ["account", "filterUnusedAccounts"],
]);

const EMPTY_ICONS: Partial<Record<FieldId, IconComponent>> = {
  tags: IconTagSlash,
  folder: IconFolderBan,
};

/** Preset values read in a deliberate order; values that come from saves sort by name. */
const PRESET_ORDER = new Set<FieldId>([
  "type",
  "shape",
  "aspect",
  "sensitiveContent",
]);

/** Short lists show every option; longer ones fold zero-count options behind one row. */
const COLLAPSE_MIN = 10;

function optionValue(option: FilterOption): string {
  const raw = isPredicateList(option.predicate.value)
    ? option.predicate.value[0]
    : option.predicate.value;
  return String(raw).toLowerCase();
}

/** A `stringArray` predicate holds a list of strings or numbers, so only those become one-item lists. */
function isListItem(value: PredicateValue): value is string | number {
  return typeof value === "string" || typeof value === "number";
}

function sortKey(option: FilterOption): string {
  return option.crumb ? `${option.crumb} ${option.label}` : option.label;
}

export function ChoiceFilter({
  field,
  options,
  matching = "any",
  rows,
  search,
  onChange,
}: {
  field: FieldId;
  options: Array<FilterOption>;
  matching?: "any" | "all";
  rows: Array<Predicate>;
  search: string;
  onChange: (rows: Array<Predicate>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const meta = FIELD_META[field];
  const { counts, empty } = useChoiceCounts(field);
  const needle = search.trim().toLowerCase();
  const FieldIcon = FIELD_ICONS[field];
  const EmptyIcon = EMPTY_ICONS[field] ?? FieldIcon;
  const emptyLabel = emptyChoiceLabel(field);
  const showEmpty =
    meta.type === "stringArray" && emptyLabel.toLowerCase().includes(needle);
  const allOptions = [...options];
  if (field === "format") {
    for (const value of counts.keys()) {
      allOptions.push({
        label: value.toUpperCase(),
        predicate: { field, operator: "some", value: [value] },
      });
    }
  }
  for (const row of rows.filter(
    (row) =>
      row.field === field &&
      ["eq", "neq", "in", "nin", "some", "every", "none"].includes(
        row.operator,
      ),
  )) {
    for (const value of isPredicateList(row.value) ? row.value : [row.value]) {
      if (
        allOptions.some((option) =>
          isChoiceSelected(
            [{ field, operator: "eq", value }],
            option.predicate,
            "any",
          ),
        )
      ) {
        continue;
      }
      if (meta.type !== "stringArray") {
        allOptions.push({
          label: String(value),
          predicate: { field, operator: "eq", value },
        });
      } else if (isListItem(value)) {
        allOptions.push({
          label: String(value),
          predicate: { field, operator: "some", value: [value] },
        });
      }
    }
  }
  const countOf = (option: FilterOption) =>
    counts.get(optionValue(option)) ?? 0;
  const selected = (option: FilterOption) =>
    isChoiceSelected(rows, option.predicate, "any") ||
    isChoiceSelected(rows, option.predicate, "exclude");
  const matches = allOptions.filter(
    (option) =>
      option.label.toLowerCase().includes(needle) ||
      option.crumb?.toLowerCase().includes(needle),
  );
  if (!PRESET_ORDER.has(field)) {
    matches.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  }
  const unused = matches.filter(
    (option) => countOf(option) === 0 && !selected(option),
  );
  const collapsed =
    !needle &&
    !expanded &&
    allOptions.length >= COLLAPSE_MIN &&
    unused.length > 0;
  const shown = collapsed
    ? matches.filter((option) => !unused.includes(option))
    : matches;
  const unusedKey = UNUSED.get(field) ?? "filterUnusedOptions";

  return (
    <>
      {choiceIsSearchable(field, options.length) ? (
        <Menu.Input
          aria-label={t("filterSearchFieldLabel", { field: fieldLabel(field) })}
          placeholder={t("searchPlaceholder")}
        />
      ) : null}
      <Menu.FilterList className={styles.list}>
        {showEmpty ? (
          <EmptyChoice
            field={field}
            label={emptyLabel}
            count={empty ? formatNumber(empty) : null}
            icon={<EmptyIcon />}
            rows={rows}
            onChange={onChange}
          />
        ) : null}
        {shown.map((option) => {
          const count = countOf(option);
          return (
            <ChoiceOption
              key={optionValue(option)}
              option={option}
              rows={rows}
              matching={matching}
              count={count ? formatNumber(count) : null}
              icon={option.icon ?? <FieldIcon />}
              onChange={onChange}
            />
          );
        })}
        {collapsed ? (
          <>
            <Menu.Separator />
            <Menu.Item closeOnClick={false} onClick={() => setExpanded(true)}>
              <Menu.ItemIcon>
                <FieldIcon />
              </Menu.ItemIcon>
              <Menu.ItemLabel>
                {t(unusedKey, {
                  count: unused.length,
                  number: formatNumber(unused.length),
                })}
              </Menu.ItemLabel>
            </Menu.Item>
          </>
        ) : null}
        {!shown.length && !showEmpty ? (
          <Menu.Item disabled>
            <Menu.ItemLabel>
              {needle ? t("noMatchesMessage") : t("noneAvailableMessage")}
            </Menu.ItemLabel>
          </Menu.Item>
        ) : null}
      </Menu.FilterList>
    </>
  );
}
