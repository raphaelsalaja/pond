import { IconAscendingSorting, IconDescendingSorting } from "@pond/icons";
import { Button, Switch, Toggle, ToggleGroup } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useId } from "react";
import type { ReactNode } from "react";
import { LIBRARY_SAVE_RADIUS_MAX } from "@/features/library/components/layouts/save-radius";
import { useLibraryNav } from "@/features/library/state/library-chrome";
import { destinationControls } from "@/shared/lib/library-nav";
import { Fields } from "../fields";
import {
  DETAILS,
  FITS,
  GAP_MAX,
  INFO_FIELDS,
  LAYOUTS,
  PRESETS,
  QUALITIES,
  SIZE_MAX,
  SIZE_MIN,
} from "../options";
import { useViewOptions } from "../use-view-options";
import styles from "./styles.module.css";

const t = messages("libraryMenus");

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset aria-label={label} className={styles.section}>
      {children}
    </fieldset>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <div className={styles.controls}>{children}</div>
    </div>
  );
}

function Control({ children }: { children: ReactNode }) {
  return <div className={styles.control}>{children}</div>;
}

function Layouts() {
  const view = useViewOptions();
  return (
    <ToggleGroup
      variant="pills"
      aria-label={t("viewLayoutLabel")}
      className={styles.layouts}
      value={[view.layout]}
      onValueChange={([next]) => {
        const match = LAYOUTS.find((option) => option.value === next);
        if (match) view.setLayout(match.value);
      }}
    >
      {LAYOUTS.map((option) => (
        <Toggle key={option.value} type="button" value={option.value}>
          {option.icon}
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function Presets() {
  const view = useViewOptions();
  const title = useId();
  return (
    <Section label={t("viewPresetsLabel")}>
      <h3 id={title} className={styles.title}>
        {t("viewPresetsLabel")}
      </h3>
      <ToggleGroup
        variant="pills"
        aria-labelledby={title}
        className={styles.presets}
        value={view.preset ? [view.preset] : []}
        onValueChange={([next]) => {
          const match = PRESETS.find((preset) => preset.value === next);
          if (match) view.applyPreset(match);
        }}
      >
        {PRESETS.map((preset) => (
          <Toggle key={preset.value} type="button" value={preset.value}>
            {preset.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </Section>
  );
}

function SortBy() {
  const view = useViewOptions();
  const ascending = view.sortDir === "asc";
  return (
    <Row label={t("viewSortByLabel")}>
      {view.sortKey === "manual" ? null : (
        <Button
          icon
          size="xs"
          variant="ghost"
          aria-label={t("viewToggleSortDirectionLabel")}
          onClick={() => view.setSortDir(ascending ? "desc" : "asc")}
        >
          {ascending ? <IconAscendingSorting /> : <IconDescendingSorting />}
        </Button>
      )}
      <Control>
        <Fields.Select
          label={t("viewSortByLabel")}
          items={view.sorts}
          value={view.sortKey}
          onValueChange={view.setSortKey}
        />
      </Control>
    </Row>
  );
}

function CardOptions() {
  const view = useViewOptions();
  return (
    <Section label={t("viewCardOptionsLabel")}>
      <h3 className={styles.title}>{t("viewCardOptionsLabel")}</h3>
      <Row label={t("viewShownInformationLabel")}>
        <Control>
          <Fields.Select
            label={t("viewShownInformationLabel")}
            items={INFO_FIELDS}
            value={view.infoField}
            disabled={!view.details.info}
            onValueChange={view.setInfoField}
          />
        </Control>
      </Row>
      <Row label={t("viewCornerRadiusLabel")}>
        <Control>
          <Fields.Measure
            label={t("viewCornerRadiusLabel")}
            value={view.rounding}
            min={0}
            max={LIBRARY_SAVE_RADIUS_MAX}
            onValueChange={view.setRounding}
          />
        </Control>
      </Row>
      <Row label={t("viewThumbnailFitLabel")}>
        <Control>
          <Fields.Select
            label={t("viewThumbnailFitLabel")}
            items={FITS}
            value={view.fit}
            onValueChange={view.setFit}
          />
        </Control>
      </Row>
      <Row label={t("viewThumbnailQualityLabel")}>
        <Control>
          <Fields.Select
            label={t("viewThumbnailQualityLabel")}
            items={QUALITIES}
            value={view.quality}
            onValueChange={view.setQuality}
          />
        </Control>
      </Row>
    </Section>
  );
}

function DisplayProperties() {
  const view = useViewOptions();
  return (
    <Section label={t("viewDisplayPropertiesLabel")}>
      <h3 className={styles.title}>{t("viewDisplayPropertiesLabel")}</h3>
      {DETAILS.map((detail) => (
        <Row key={detail.value} label={detail.label}>
          <Switch.Root
            aria-label={detail.label}
            checked={view.details[detail.value]}
            onCheckedChange={(on) => view.setDetail(detail.value, on)}
          />
        </Row>
      ))}
    </Section>
  );
}

export function ViewOptions() {
  const view = useViewOptions();
  const controls = destinationControls(useLibraryNav());
  const list = view.layout === "list";
  return (
    <div className={styles.panel}>
      <Section label={t("viewLayoutLabel")}>
        <Layouts />
      </Section>
      <Presets />
      <Section
        label={
          controls.sort ? t("viewSortingAndSizeLabel") : t("viewSizeLabel")
        }
      >
        {controls.sort ? <SortBy /> : null}
        <Row label={t("viewSizeLabel")}>
          <Control>
            <Fields.Measure
              label={t("viewSizeLabel")}
              value={view.size}
              min={SIZE_MIN}
              max={SIZE_MAX}
              disabled={list}
              onValueChange={view.setSize}
            />
          </Control>
        </Row>
        <Row label={t("viewGapLabel")}>
          <Control>
            <Fields.Measure
              label={t("viewGapLabel")}
              value={view.gap}
              min={0}
              max={GAP_MAX}
              disabled={list}
              onValueChange={view.setGap}
            />
          </Control>
        </Row>
      </Section>
      {controls.subfolders ? (
        <Section label={t("viewFoldersLabel")}>
          <h3 className={styles.title}>{t("viewFoldersLabel")}</h3>
          <Row label={t("viewShowSubfolderContentsLabel")}>
            <Switch.Root
              aria-label={t("viewShowSubfolderContentsLabel")}
              checked={view.subfolders}
              onCheckedChange={view.setSubfolders}
            />
          </Row>
        </Section>
      ) : null}
      <CardOptions />
      <DisplayProperties />
    </div>
  );
}
