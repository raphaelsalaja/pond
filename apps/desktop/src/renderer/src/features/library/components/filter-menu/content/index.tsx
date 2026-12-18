import { IconMagnifier } from "@pond/icons";
import type { FieldId, Predicate } from "@pond/schema/filters/types";
import { Menu } from "@pond/ui";
import { messages } from "@shared/i18n";
import { fieldLabel } from "@/features/search/field-labels";
import { fieldIcon } from "@/features/search/query";

const t = messages("libraryMenus");

export function ContentFilter({
  field,
  rows,
  search,
  onChange,
}: {
  field: FieldId;
  rows: Array<Predicate>;
  search: string;
  onChange: (rows: Array<Predicate>) => void;
}) {
  const label = fieldLabel(field);
  const Icon = fieldIcon(field);
  const rules = rows.filter((row) => row.field === field);
  const contains = rules.find((row) => row.operator === "contains")?.value;
  const phrase =
    contains === null || contains === undefined ? null : String(contains);
  const draft = search.trim();
  const apply = (rule?: Predicate) =>
    onChange([
      ...rows.filter((row) => row.field !== field),
      ...(rule ? [rule] : []),
    ]);
  return (
    <>
      <Menu.Input
        aria-label={t("filterSearchInFieldLabel", { field: label })}
        placeholder={t("searchPlaceholder")}
      />
      <Menu.FilterList>
        {draft && draft !== phrase ? (
          <Menu.Item
            closeOnClick={false}
            onClick={() => apply({ field, operator: "contains", value: draft })}
          >
            <Menu.ItemIcon>
              <IconMagnifier />
            </Menu.ItemIcon>
            <Menu.ItemLabel title={draft}>
              {t("filterContains", { text: draft })}
            </Menu.ItemLabel>
          </Menu.Item>
        ) : null}
        {phrase ? (
          <Menu.CheckboxItem
            closeOnClick={false}
            checked
            onCheckedChange={() => apply()}
          >
            <Menu.CheckboxItemIndicator reveal="active" />
            <Menu.ItemIcon>
              <IconMagnifier />
            </Menu.ItemIcon>
            <Menu.ItemLabel title={phrase}>
              {t("filterContains", { text: phrase })}
            </Menu.ItemLabel>
          </Menu.CheckboxItem>
        ) : null}
        {[true, false].map((value) => (
          <Menu.CheckboxItem
            key={String(value)}
            closeOnClick={false}
            checked={rules.some(
              (row) =>
                row.operator === "exists" && row.value === value && !row.negate,
            )}
            onCheckedChange={(checked) =>
              apply(checked ? { field, operator: "exists", value } : undefined)
            }
          >
            <Menu.CheckboxItemIndicator reveal="active" />
            <Menu.ItemIcon>
              <Icon />
            </Menu.ItemIcon>
            <Menu.ItemLabel>
              {value
                ? t("filterWithField", { field: label })
                : t("filterWithoutField", { field: label })}
            </Menu.ItemLabel>
          </Menu.CheckboxItem>
        ))}
      </Menu.FilterList>
    </>
  );
}
