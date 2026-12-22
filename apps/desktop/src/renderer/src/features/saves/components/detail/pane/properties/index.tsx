import { IconCopy, IconDots } from "@pond/icons";
import type { IconComponent } from "@pond/icons/types";
import { sensitiveContentBand } from "@pond/schema/content-safety";
import type { SensitiveContentBand } from "@pond/schema/content-safety";
import { FIELD_META } from "@pond/schema/filters/meta";
import { Menu, Rating } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { ColorSwatch } from "@/features/saves/components/detail/color-swatch";
import { useSaveDetail } from "@/features/saves/hooks/use-save-detail";
import { groupDetailRows } from "@/features/saves/lib/detail";
import type { DetailRow } from "@/features/saves/lib/detail";
import {
  deriveTypeLabel,
  pickPrimaryFile,
} from "@/features/saves/lib/media/units";
import { sensitiveContentMenuItem } from "@/features/saves/lib/menu/sensitive";
import type { Save } from "@/features/saves/types";
import { fieldLabel, presetLabel } from "@/features/search/field-labels";
import { PropertyList } from "@/shared/components/property-list";
import { SpecMenu } from "@/shared/components/spec-context-menu";
import { displayUrl, formatBytes } from "@/shared/lib/format";
import { DetailSection } from "../detail-section";
import { copyFact, factFilters, factMenu, ratingMenu } from "./fact-actions";
import { AuthorAvatar, ControlRow, FactRow, SourceMark } from "./fact-row";
import { buildRowMenu, primaryRowAction } from "./row-actions";
import { totalSize } from "./total-size";
import styles from "./styles.module.css";

const t = messages("saveDetails");
const saveMenu = messages("saveMenu");

const METRIC_IDS = new Set([
  "views",
  "likes",
  "comments",
  "retweets",
  "quotes",
  "bookmarks",
  "shares",
]);

/** Facts that open Library filters; the other rows open profiles, accounts, or matching saves. */
const FACT_IDS = new Set([
  "type",
  "duration",
  "dimensions",
  "size",
  "container",
  "videoCodec",
  "audioCodec",
  "bitrate",
  "colorSpace",
  "taken",
  "published",
  "imported",
  "modified",
  "id",
]);

const DATE_IDS = new Set(["taken", "published", "imported", "modified"]);

/** Relies on the detail formatter joining time and day with " · ". */
function day(value: string): string {
  return value.split(" · ").at(-1) ?? value;
}

function propertyRows(rows: Array<DetailRow>, save: Save): Array<DetailRow> {
  const out = rows.flatMap((row): Array<DetailRow> => {
    if (row.id === "type" || row.id === "size") {
      return [];
    }
    if (METRIC_IDS.has(row.id) && row.value.trim() === "0") {
      return [];
    }
    if (row.id === "imported") {
      return [{ ...row, label: t("rowAddedLabel") }];
    }
    return [row];
  });
  out.push({
    id: "type",
    label: fieldLabel("type"),
    value: deriveTypeLabel(pickPrimaryFile(save), save) ?? t("fileTypeName"),
    kind: "text",
  });
  const size = totalSize(save);
  if (size) {
    out.push({
      id: "size",
      label: fieldLabel("fileSize"),
      value: formatBytes(size),
      kind: "text",
    });
  }
  const added = out.find((row) => row.id === "imported");
  return out.filter(
    (row) =>
      row.id !== "modified" || !added || day(row.value) !== day(added.value),
  );
}

/** Keyed by the group's id from `groupDetailRows`. */
const GROUP_TITLES = new Map<string, () => string>([
  ["Origin", () => fieldLabel("source")],
  ["File", () => t("groupMetadataTitle")],
  ["Camera", () => t("groupCameraTitle")],
  ["Dates", () => t("groupDatesTitle")],
  ["Activity", () => t("groupActivityTitle")],
]);

function sensitivityText(band: SensitiveContentBand): string {
  const preset = FIELD_META.sensitiveContent.presets?.find(
    (option) => option.id === band,
  );
  return preset ? presetLabel("sensitiveContent", preset) : band;
}

interface MenuEntry {
  label: string;
  value: string;
  items: () => Array<MenuItemSpec>;
}

function groupMenu(
  title: string,
  entries: ReadonlyArray<MenuEntry>,
): Array<MenuItemSpec> {
  const text = entries
    .map((entry) =>
      t("groupCopyLine", { label: entry.label, value: entry.value }),
    )
    .join("\n");
  return [
    {
      label: saveMenu("factCopyLabel", { label: title }),
      icon: <IconCopy />,
      onClick: () => copyFact(title, text),
    },
    { type: "separator" },
    ...entries.flatMap((entry): Array<MenuItemSpec> => {
      const items = entry.items();
      const actions = items.filter((item) => item.type !== "separator");
      if (actions.length === 0) return [];
      if (actions.length === 1) return actions;
      return [{ type: "submenu", label: entry.label, items }];
    }),
  ];
}

function Group({
  label,
  entries,
  children,
}: {
  label: string;
  entries: ReadonlyArray<MenuEntry>;
  children: React.ReactNode;
}) {
  const title = GROUP_TITLES.get(label)?.() ?? label;
  return (
    <DetailSection
      title={title}
      action={
        <SpecMenu buildItems={() => groupMenu(title, entries)} align="end">
          <Menu.Trigger
            icon
            size="xs"
            variant="ghost"
            aria-label={t("groupActionsLabel", { title })}
          >
            <IconDots size={12} />
          </Menu.Trigger>
        </SpecMenu>
      }
    >
      <div className={styles.card}>
        <PropertyList.Root>{children}</PropertyList.Root>
      </div>
    </DetailSection>
  );
}

function rowDisplay(row: DetailRow): string {
  if (row.kind === "url") return displayUrl(row.value);
  return DATE_IDS.has(row.id) ? day(row.value) : row.value;
}

function rowMenu(row: DetailRow, save: Save): Array<MenuItemSpec> {
  if (!FACT_IDS.has(row.id)) {
    return buildRowMenu(row, save);
  }
  const filters = factFilters({ ...row, display: rowDisplay(row) }, save);
  return factMenu(row.label, row.value, filters);
}

function ratingEntry(
  rating: number | null,
  onRate: (rating: number) => void,
): Array<MenuEntry> {
  if (rating === null) {
    return [];
  }
  return [
    {
      label: fieldLabel("rating"),
      value: rating ? t("ratingValue", { rating }) : t("notRatedLabel"),
      items: () => ratingMenu(rating, onRate),
    },
  ];
}

/** `null` is a mixed value, such as several saves with different ratings. */
function RatingRow({
  rating,
  onRate,
}: {
  rating: number | null;
  onRate: (rating: number) => void;
}) {
  return (
    <ControlRow
      label={fieldLabel("rating")}
      menu={rating === null ? undefined : () => ratingMenu(rating, onRate)}
    >
      <Rating size="sm" value={rating} onValueChange={onRate} />
    </ControlRow>
  );
}

function Row({
  row,
  save,
  avatarUrl,
  sourceLogo,
  SourceIcon,
}: {
  row: DetailRow;
  save: Save;
  avatarUrl: string | null;
  sourceLogo: string | null;
  SourceIcon: IconComponent | null;
}) {
  const display = rowDisplay(row);
  const icon =
    row.kind === "author" || row.kind === "account" ? (
      <AuthorAvatar
        name={row.value}
        avatarUrl={row.kind === "author" ? avatarUrl : (row.avatarUrl ?? null)}
      />
    ) : row.kind === "platform" ? (
      <SourceMark logo={sourceLogo} Icon={SourceIcon} />
    ) : undefined;

  if (FACT_IDS.has(row.id)) {
    return (
      <FactRow
        label={row.label}
        title={row.value}
        menu={() => rowMenu(row, save)}
      >
        {display}
      </FactRow>
    );
  }
  const action = primaryRowAction(row, save);
  return (
    <FactRow
      label={row.label}
      icon={icon}
      title={row.value}
      onClick={action?.run}
      menu={() => rowMenu(row, save)}
    >
      {display}
    </FactRow>
  );
}

interface RatingProps {
  /** `null` is a mixed value, such as several saves with different ratings. */
  rating: number | null;
  onRate: (rating: number) => void;
}

function SaveGroups({ save, rating, onRate }: RatingProps & { save: Save }) {
  const { rows, avatarUrl, sourceLogo, sourceIcon } = useSaveDetail(save.id);
  const sensitivity = sensitiveContentBand(save.sensitiveScore);
  const sensitive =
    sensitivity === "likely-sensitive" || sensitivity === "possible-sensitive";
  const colors = save.dominantColors?.slice(0, 8) ?? [];
  const sensitivityLabel = sensitivityText(sensitivity);
  const sensitivityMenu = (): Array<MenuItemSpec> => [
    sensitiveContentMenuItem({
      ids: [save.id],
      saves: [save],
      allTrashed: save.deletedAt !== null && save.deletedAt !== undefined,
    }),
  ];
  const entriesFor = (
    title: string,
    groupRows: Array<DetailRow>,
  ): Array<MenuEntry> => [
    ...(title === "File" ? ratingEntry(rating, onRate) : []),
    ...groupRows.map((row) => ({
      label: row.label,
      value: row.kind === "url" ? row.value : rowDisplay(row),
      items: () => rowMenu(row, save),
    })),
    ...(title === "File" && sensitive
      ? [
          {
            label: t("rowSensitivityLabel"),
            value: sensitivityLabel,
            items: sensitivityMenu,
          },
        ]
      : []),
  ];

  return groupDetailRows(propertyRows(rows, save)).map((group) => (
    <Group
      key={group.title}
      label={group.title}
      entries={entriesFor(group.title, group.rows)}
    >
      {group.title === "File" ? (
        <RatingRow rating={rating} onRate={onRate} />
      ) : null}
      {group.rows.map((row) => (
        <Row
          key={row.id}
          row={row}
          save={save}
          avatarUrl={avatarUrl}
          sourceLogo={sourceLogo}
          SourceIcon={sourceIcon}
        />
      ))}
      {group.title === "File" && sensitive ? (
        <FactRow label={t("rowSensitivityLabel")} menu={sensitivityMenu}>
          {sensitivityLabel}
        </FactRow>
      ) : null}
      {group.title === "File" && colors.length ? (
        <ControlRow label={t("rowColorsLabel")}>
          <span className={styles.colors}>
            {colors.map((color) => (
              <ColorSwatch
                key={color}
                color={color}
                primaryColor={save.primaryColor ?? null}
                saveId={save.id}
              />
            ))}
          </span>
        </ControlRow>
      ) : null}
    </Group>
  ));
}

function SelectionGroups({
  saves,
  rating,
  onRate,
}: RatingProps & { saves: ReadonlyArray<Save> }) {
  const size = formatBytes(
    saves.reduce((total, save) => total + totalSize(save), 0),
  );
  const sizeLabel = fieldLabel("fileSize");
  const sizeMenu = (): Array<MenuItemSpec> => [
    {
      label: saveMenu("factCopyLabel", { label: sizeLabel }),
      icon: <IconCopy />,
      onClick: () => copyFact(sizeLabel, size),
    },
  ];
  return (
    <Group
      label="File"
      entries={[
        ...ratingEntry(rating, onRate),
        { label: sizeLabel, value: size, items: sizeMenu },
      ]}
    >
      <RatingRow rating={rating} onRate={onRate} />
      <FactRow label={sizeLabel} menu={sizeMenu}>
        {size}
      </FactRow>
    </Group>
  );
}

export function SaveProperties({
  saves,
  ...rating
}: RatingProps & { saves: ReadonlyArray<Save> }) {
  const single = saves.length === 1 ? saves[0] : undefined;
  return single ? (
    <SaveGroups save={single} {...rating} />
  ) : (
    <SelectionGroups saves={saves} {...rating} />
  );
}
