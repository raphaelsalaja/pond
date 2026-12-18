import {
  IconArrowRotateAnticlockwise,
  IconCalendar,
  IconCircleInfo,
  IconCompass,
  IconFilterPlus,
  IconImageSparkle,
  IconLayers,
  IconMediaLibrary,
  IconTextToImage,
} from "@pond/icons";
import type { IconComponent } from "@pond/icons/types";
import type { FieldId } from "@pond/schema/filters/types";
import { Menu, Tooltip } from "@pond/ui";
import { messages } from "@shared/i18n";
import { libraryHeader } from "@/features/library/state/library-header";
import { fieldLabel } from "@/features/search/field-labels";
import { fieldIcon } from "@/features/search/query";
import { useMenuFilterQuery } from "@/shared/hooks/use-menu-filter-query";
import { FilterPopup } from "../chip";
import { FILTER_SECTIONS, fieldMatchesQuery, presetOptions } from "../options";
import type { FilterOption } from "../options";
import { filterToolbar, useFilterToolbar } from "../toolbar-state";
import styles from "./styles.module.css";

const t = messages("libraryMenus");

const SECTION_ICONS = {
  discovery: IconCompass,
  organize: IconLayers,
  media: IconMediaLibrary,
  details: IconCircleInfo,
  dates: IconCalendar,
} satisfies Record<string, IconComponent>;

const OVERLAY_LABELS = {
  visual: t("filterVisualMatchLabel"),
  semantic: t("filterSemanticLabel"),
};

export function CustomizeFilters({
  choices,
  activeFields,
  semanticActive,
  visualActive,
}: {
  choices: Partial<Record<FieldId, Array<FilterOption>>>;
  activeFields: Array<FieldId>;
  semanticActive: boolean;
  visualActive: boolean;
}) {
  const { pinned, overlays } = useFilterToolbar();
  const { query: search, onValueChange, reset } = useMenuFilterQuery();
  const overlayQuery = search.trim().toLowerCase();
  const showSemantic =
    !overlayQuery ||
    OVERLAY_LABELS.semantic.toLowerCase().includes(overlayQuery);
  const showVisual =
    !overlayQuery || OVERLAY_LABELS.visual.toLowerCase().includes(overlayQuery);
  const sections = FILTER_SECTIONS.map((section) => ({
    ...section,
    fields: section.fields.filter((field) =>
      fieldMatchesQuery(field, search, choices[field] ?? presetOptions(field)),
    ),
  })).filter((section) => section.fields.length > 0);
  const fields = sections.flatMap((section) => section.fields);
  const searching = overlayQuery.length > 0;

  const renderOverlay = (overlay: "visual" | "semantic") => {
    const label = OVERLAY_LABELS[overlay];
    const active = overlay === "visual" ? visualActive : semanticActive;
    const Icon = overlay === "visual" ? IconImageSparkle : IconTextToImage;
    return (
      <Menu.CheckboxItem
        key={overlay}
        checked={overlays.includes(overlay)}
        closeOnClick={false}
        onCheckedChange={(checked) =>
          filterToolbar.setOverlayPinned(overlay, checked)
        }
      >
        <Menu.CheckboxItemIndicator />
        <Menu.ItemIcon>
          <Icon />
        </Menu.ItemIcon>
        <Menu.ItemLabel>{label}</Menu.ItemLabel>
        {active ? (
          <Menu.SecondaryLabel>{t("filterActiveLabel")}</Menu.SecondaryLabel>
        ) : null}
      </Menu.CheckboxItem>
    );
  };

  const renderField = (field: FieldId) => {
    const Icon = fieldIcon(field);
    return (
      <Menu.CheckboxItem
        key={field}
        checked={pinned.includes(field)}
        closeOnClick={false}
        onCheckedChange={(checked) => filterToolbar.setPinned(field, checked)}
      >
        <Menu.CheckboxItemIndicator />
        <Menu.ItemIcon>
          <Icon />
        </Menu.ItemIcon>
        <Menu.ItemLabel>{fieldLabel(field)}</Menu.ItemLabel>
        {activeFields.includes(field) ? (
          <Menu.SecondaryLabel>{t("filterActiveLabel")}</Menu.SecondaryLabel>
        ) : null}
      </Menu.CheckboxItem>
    );
  };

  const renderSubmenu = (
    id: keyof typeof SECTION_ICONS,
    label: string,
    items: Array<ReturnType<typeof renderField>>,
  ) => {
    const Icon = SECTION_ICONS[id];
    return (
      <Menu.SubmenuRoot key={id}>
        <Menu.SubmenuTrigger>
          <Menu.ItemIcon>
            <Icon />
          </Menu.ItemIcon>
          <Menu.ItemLabel>{label}</Menu.ItemLabel>
        </Menu.SubmenuTrigger>
        <Menu.Portal>
          <Menu.Positioner
            side="inline-end"
            align="start"
            sideOffset={4}
            alignOffset={-6}
          >
            <FilterPopup>{items}</FilterPopup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.SubmenuRoot>
    );
  };

  return (
    <Menu.FilterProvider
      filter={null}
      value={search}
      onValueChange={onValueChange}
    >
      <Menu.Root
        onOpenChange={(open) => {
          if (!open) return;
          libraryHeader.closePopover();
          reset();
        }}
      >
        <Tooltip label={t("filterCustomizeLabel")} side="bottom">
          <Menu.Trigger
            icon
            size="sm"
            variant="ghost"
            aria-label={t("filterCustomizeLabel")}
          >
            <IconFilterPlus />
          </Menu.Trigger>
        </Tooltip>
        <Menu.Portal>
          <Menu.Positioner side="bottom" align="start" sideOffset={6}>
            <FilterPopup className={styles.popup}>
              <Menu.Input
                aria-label={t("filterFindLabel")}
                placeholder={t("searchPlaceholder")}
              />
              <Menu.FilterList className={styles.content}>
                <Menu.List>
                  {searching ? (
                    <>
                      {showVisual ? renderOverlay("visual") : null}
                      {showSemantic ? renderOverlay("semantic") : null}
                      {fields.map(renderField)}
                    </>
                  ) : (
                    <>
                      {renderSubmenu(
                        "discovery",
                        t("filterSectionDiscoveryLabel"),
                        [renderOverlay("visual"), renderOverlay("semantic")],
                      )}
                      {sections.map((section) =>
                        renderSubmenu(
                          section.id,
                          section.label,
                          section.fields.map(renderField),
                        ),
                      )}
                    </>
                  )}
                  {searching &&
                  fields.length === 0 &&
                  !showSemantic &&
                  !showVisual ? (
                    <Menu.Item disabled>
                      <Menu.ItemLabel>{t("noMatchesMessage")}</Menu.ItemLabel>
                    </Menu.Item>
                  ) : null}
                </Menu.List>
                <Menu.Separator />
                <Menu.Item onClick={() => filterToolbar.restoreDefaults()}>
                  <Menu.ItemIcon>
                    <IconArrowRotateAnticlockwise />
                  </Menu.ItemIcon>
                  <Menu.ItemLabel>{t("filterResetLabel")}</Menu.ItemLabel>
                </Menu.Item>
                <Menu.Item onClick={() => filterToolbar.setLayout("applied")}>
                  <Menu.ItemLabel>{t("filterUseAppliedLabel")}</Menu.ItemLabel>
                </Menu.Item>
              </Menu.FilterList>
            </FilterPopup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </Menu.FilterProvider>
  );
}
