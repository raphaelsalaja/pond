import {
  IconCircleUser as Account,
  IconAperture as ApertureIcon,
  IconGridLayoutRows as AspectIcon,
  IconCalendarCheck as CalendarCheck,
  IconCalendarDate as CalendarDate,
  IconCalendarPen as CalendarPen,
  IconCalendarPlus as CalendarPlus,
  IconCamera as CameraMakeIcon,
  IconCameraOpen as CameraModelIcon,
  IconChatBubble as Caption,
  IconHeart as FavoriteIcon,
  IconFile as FileIcon,
  IconCopy as FilesIcon,
  IconFocus as FocalLengthIcon,
  IconFolder as FolderIcon,
  IconSpellCheck as FontActivatedIcon,
  IconFileOpen as FormatIcon,
  IconHeading1 as Heading,
  IconVector as HeightIcon,
  IconDownload as ImportIcon,
  IconInbox as InboxIcon,
  IconEyeLens as LensIcon,
  IconLink2 as LinkIcon,
  IconListFavs as ListIcon,
  IconMicrophone as Mic,
  IconMusicNote as Music,
  IconGridLayoutCols as OrientationIcon,
  IconPalette as Palette,
  IconPencil as Pencil,
  IconLayers as PostIcon,
  IconShieldCheck as SafetyIcon,
  IconTextAlignLeft as DescriptionIcon,
  IconCameraSparkle as SensitivityIcon,
  IconServer as SizeIcon,
  IconStar as Star,
  IconTag as Tag,
  IconText as TextIcon,
  IconStopwatch as Timer,
  IconGlobe as UrlIcon,
  IconUser as User,
  IconImage as WidthIcon,
} from "@pond/icons";
import type { IconComponent } from "@pond/icons/types";
import { COLOR_PRESETS, readColorMatch } from "@pond/schema/filters/color";
import { FIELD_META } from "@pond/schema/filters/meta";
import type {
  ComparatorId,
  FieldId,
  Predicate,
} from "@pond/schema/filters/types";
import { messages } from "@shared/i18n";
import {
  colorPresetLabel,
  dateFieldLabel,
  datePresetLabel,
  fieldLabel,
  presetLabel,
} from "@/features/search/field-labels";
import { accountChipLabel } from "@/features/search/lib/account-aliases";
import { DATE_PRESETS, serializePredicate } from "@/features/search/lib/syntax";

const t = messages("filters");

const orientationField = "shape";
export const FIELD_ICONS = {
  title: Heading,
  tags: Tag,
  folder: FolderIcon,
  list: ListIcon,
  source: LinkIcon,
  post: PostIcon,
  importedFrom: ImportIcon,
  inbox: InboxIcon,
  type: FileIcon,
  format: FormatIcon,
  fileCount: FilesIcon,
  duration: Timer,
  fontFamily: TextIcon,
  fontActivated: FontActivatedIcon,
  bpm: Music,
  cameraMake: CameraMakeIcon,
  cameraModel: CameraModelIcon,
  lensModel: LensIcon,
  focalLength: FocalLengthIcon,
  aperture: ApertureIcon,
  iso: SensitivityIcon,
  [orientationField]: OrientationIcon,
  aspect: AspectIcon,
  creator: User,
  account: Account,
  description: DescriptionIcon,
  note: Pencil,
  caption: Caption,
  transcript: Mic,
  sensitiveContent: SafetyIcon,
  color: Palette,
  savedAt: CalendarPlus,
  publishedAt: CalendarCheck,
  modifiedAt: CalendarPen,
  takenAt: CalendarDate,
  rating: Star,
  favorite: FavoriteIcon,
  fileSize: SizeIcon,
  width: WidthIcon,
  height: HeightIcon,
  url: UrlIcon,
} satisfies Record<FieldId, IconComponent>;
export function fieldIcon(field: FieldId): IconComponent {
  return FIELD_ICONS[field];
}

const COMPARATOR_SYMBOL = new Map<ComparatorId, string>([
  ["gt", ">"],
  ["gte", "≥"],
  ["lt", "<"],
  ["lte", "≤"],
  ["neq", "≠"],
]);

interface PredicateChip {
  icon: IconComponent;
  label: string;
  title: string;
  swatch?: string;
  negated: boolean;
}

function dateLabel(iso: string): string {
  const preset = DATE_PRESETS.find((d) => d.iso === iso);
  return preset ? datePresetLabel(preset) : iso;
}

function isDatePreset(iso: string): boolean {
  return DATE_PRESETS.some((d) => d.iso === iso);
}

export function describePredicate(predicate: Predicate): PredicateChip {
  const { field, operator, value } = predicate;
  const meta = FIELD_META[field];
  const name = fieldLabel(field);
  const icon = FIELD_ICONS[field];
  const title = serializePredicate(predicate) ?? name;

  const base: Omit<PredicateChip, "label" | "negated"> & {
    label?: string;
    negated?: boolean;
  } = { icon, title };

  switch (meta.type) {
    case "enum": {
      const negated = operator === "neq" || operator === "nin";
      if (field === "post") return { ...base, label: name, negated };
      const list = (Array.isArray(value) ? value : [value]).map((v) =>
        field === "account" ? accountChipLabel(String(v)) : String(v),
      );
      return { ...base, label: list.join(t("chipValueSeparator")), negated };
    }
    case "stringArray": {
      const negated = operator === "none";
      const list = (Array.isArray(value) ? value : [value]).map((v) => {
        const preset = meta.presets?.find((p) => String(p.value) === String(v));
        return preset ? presetLabel(field, preset) : String(v);
      });
      return { ...base, label: list.join(t("chipValueSeparator")), negated };
    }
    case "optional": {
      if (operator === "contains") {
        return {
          ...base,
          label: t("chipFieldValue", { field: name, value: String(value) }),
          negated: false,
        };
      }
      const has = value !== false;
      const noun = name.toLowerCase();
      return {
        ...base,
        label: t(has ? "chipHasField" : "chipNoField", { field: noun }),
        negated: !has,
      };
    }
    case "color": {
      const hex = readColorMatch(value)?.hex ?? "";
      const preset = COLOR_PRESETS.find(
        (c) => c.hex.toLowerCase() === hex.toLowerCase(),
      );
      return {
        ...base,
        label: preset ? colorPresetLabel(preset) : hex,
        swatch: hex,
        negated: Boolean(predicate.negate),
      };
    }
    case "number": {
      if (operator === "between" && Array.isArray(value)) {
        return { ...base, label: `${value[0]}–${value[1]}`, negated: false };
      }
      const sym = COMPARATOR_SYMBOL.get(operator);
      return {
        ...base,
        label: sym ? `${sym} ${value}` : String(value),
        negated: operator === "neq",
      };
    }
    case "date": {
      const dateField = dateFieldLabel(field);
      if (operator === "between" && Array.isArray(value)) {
        return {
          ...base,
          label: t("chipDateRange", {
            field: dateField,
            from: dateLabel(String(value[0] ?? "")),
            to: dateLabel(String(value[1] ?? "")),
          }),
          negated: false,
        };
      }
      const iso = String(value ?? "");
      const sym = COMPARATOR_SYMBOL.get(operator);
      const text = dateLabel(iso);
      const valuePart =
        sym && !(operator === "gte" && isDatePreset(iso))
          ? `${sym} ${text}`
          : text;
      return {
        ...base,
        label: t("chipDate", { field: dateField, date: valuePart }),
        negated: false,
      };
    }
    case "boolean": {
      const preset = meta.presets?.find((p) => p.value === value);
      return {
        ...base,
        label: preset ? presetLabel(field, preset) : name,
        negated: value === false,
      };
    }
    default:
      return { ...base, label: String(value ?? ""), negated: false };
  }
}
