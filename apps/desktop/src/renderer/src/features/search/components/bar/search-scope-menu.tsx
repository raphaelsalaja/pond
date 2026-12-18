import type { Prefs } from "@pond/schema";
import type { KeywordSearchScope } from "@pond/schema/api";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";

const t = messages("search");

export type SearchScopes = Prefs["search"]["scopes"];

const OPTIONS = [
  { key: "title", scope: "title", label: () => t("scopeNameLabel") },
  {
    key: "description",
    scope: "description",
    label: () => t("scopeDescriptionLabel"),
  },
  { key: "creator", scope: "creator", label: () => t("scopeCreatorLabel") },
  { key: "folder", scope: "folder", label: () => t("scopeFolderNameLabel") },
  {
    key: "folderDescription",
    scope: "folder-description",
    label: () => t("scopeFolderDescriptionLabel"),
  },
  {
    key: "extension",
    scope: "extension",
    label: () => t("scopeExtensionLabel"),
  },
  { key: "tags", scope: "tags", label: () => t("scopeTagsLabel") },
  { key: "url", scope: "url", label: () => t("scopeUrlLabel") },
  {
    key: "annotation",
    scope: "annotation",
    label: () => t("scopeAnnotationsLabel"),
  },
  { key: "notes", scope: "notes", label: () => t("scopeNotesLabel") },
] as const satisfies ReadonlyArray<{
  key: keyof SearchScopes;
  scope: KeywordSearchScope;
  label: () => string;
}>;

export function keywordScopesFromPrefs(
  scopes: SearchScopes,
): Array<KeywordSearchScope> | undefined {
  const active = OPTIONS.flatMap((option): Array<KeywordSearchScope> =>
    scopes[option.key] ? [option.scope] : [],
  );
  return active.length === OPTIONS.length ? undefined : active;
}

export function buildSearchScopeItems({
  scopes,
  onChange,
}: {
  scopes: SearchScopes;
  onChange: (scopes: SearchScopes) => void;
}): Array<MenuItemSpec> {
  const activeCount = OPTIONS.filter((option) => scopes[option.key]).length;
  const all = activeCount === OPTIONS.length;
  return [
    {
      type: "checkbox",
      label: t("scopeAllFieldsLabel"),
      indicator: "check",
      checked: all,
      onCheckedChange: (checked) => {
        if (!checked) return;
        onChange({
          title: true,
          description: true,
          creator: true,
          tags: true,
          notes: true,
          url: true,
          folder: true,
          folderDescription: true,
          extension: true,
          annotation: true,
        });
      },
    },
    { type: "separator" },
    ...OPTIONS.map((option): MenuItemSpec => ({
      type: "checkbox",
      label: option.label(),
      indicator: "check",
      checked: scopes[option.key],
      disabled: scopes[option.key] && activeCount === 1,
      onCheckedChange: (checked) =>
        onChange({ ...scopes, [option.key]: checked }),
    })),
  ];
}
