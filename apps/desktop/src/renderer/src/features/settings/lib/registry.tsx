import {
  IconPalette as Appearance,
  IconCanvas as Canvas,
  IconDownload as Downloads,
  IconPuzzle as Extension,
  IconNut as General,
  IconShieldCheck as Health,
  IconFolderBolt as RulesIcon,
  IconGlobe as ShareLinks,
  IconFolder as Library,
  IconCode as LocalApi,
  IconBracketsCurly as Mcp,
  IconUser as Personalization,
  IconImage as Preview,
  IconMagicWand as Processing,
  IconCube as Providers,
  IconCalendar as Schedule,
  IconKeyboard as Shortcuts,
  IconServer as Storage,
  IconRefresh as Sync,
  IconTag as Tags,
} from "@pond/icons";
import type { IconComponent } from "@pond/icons/types";
import { SETTINGS_GROUP_ORDER, SETTINGS_SECTIONS } from "@pond/schema";
import type { SettingsGroup, SettingsSection } from "@pond/schema";
import { DOWNLOAD_SOURCE_IDS } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import { messages } from "@shared/i18n";
import type { ReactNode } from "react";
import type { SectionConfig } from "@/features/settings/components/engine";
import { sourceSectionId } from "@/features/settings/lib/download-sources";
import { SECTION_CONFIGS } from "@/features/settings/lib/sections";
import { BrandTile } from "@/features/sources";

const ICONS = new Map<string, IconComponent>([
  ["general", General],
  ["viewer", Preview],
  ["canvas", Canvas],
  ["appearance", Appearance],
  ["shortcuts", Shortcuts],
  ["extension", Extension],
  ["local-api", LocalApi],
  ["share-links", ShareLinks],
  ["tags", Tags],
  ["library", Library],
  ["library-sync", Sync],
  ["health", Health],
  ["rules", RulesIcon],
  ["processing", Processing],
  ["models", Providers],
  ["personalization", Personalization],
  ["mcp", Mcp],
  ["storage", Storage],
  ["schedule", Schedule],
  ["downloads", Downloads],
]);

const SOURCE_SECTIONS = new Map(
  DOWNLOAD_SOURCE_IDS.map((source): [string, ExternalSource] => [
    sourceSectionId(source),
    source,
  ]),
);

function sectionIcon(id: string): ReactNode {
  const Icon = ICONS.get(id);
  if (Icon) return <Icon />;
  const source = SOURCE_SECTIONS.get(id);
  return source ? <BrandTile source={source} size={14} /> : null;
}

const t = messages("settings");

/** Page names in the interface language. Source pages keep the site's own name. */
const SECTION_LABELS = new Map<string, string>([
  ["general", t("generalLabel")],
  ["viewer", t("viewerLabel")],
  ["canvas", t("canvasLabel")],
  ["appearance", t("appearanceLabel")],
  ["shortcuts", t("shortcutsLabel")],
  ["library", t("libraryLabel")],
  ["library-sync", t("librarySyncLabel")],
  ["tags", t("tagsLabel")],
  ["rules", t("rulesLabel")],
  ["health", t("healthLabel")],
  ["storage", t("storageLabel")],
  ["processing", t("processingLabel")],
  ["schedule", t("scheduleLabel")],
  ["downloads", t("downloadsLabel")],
  ["models", t("modelsLabel")],
  ["personalization", t("personalizationLabel")],
  ["extension", t("extensionLabel")],
  ["local-api", t("localApiLabel")],
  ["mcp", t("mcpLabel")],
  ["share-links", t("shareLinksLabel")],
]);

const GROUP_LABELS = {
  general: null,
  library: t("workspaceGroupLabel"),
  harvesting: t("harvestingGroupLabel"),
  ai: t("intelligenceGroupLabel"),
  connections: t("connectionsGroupLabel"),
} satisfies Record<SettingsGroup, string | null>;

export interface SectionDef extends SettingsSection {
  icon: ReactNode;
  config: SectionConfig;
}

export const SECTIONS: Array<SectionDef> = SETTINGS_SECTIONS.map((section) => {
  const icon = sectionIcon(section.id);
  const config = SECTION_CONFIGS.get(section.id);
  if (!icon || !config) {
    throw new Error(`settings registry missing renderer for "${section.id}"`);
  }
  const label = SECTION_LABELS.get(section.id) ?? section.label;
  return { ...section, label, icon, config };
});

const BESPOKE_SECTION_IDS = new Set([
  "tags",
  "rules",
  "models",
  "personalization",
  "mcp",
  "local-api",
  "library-sync",
  "share-links",
]);

export function isBespokeSection(section: SectionDef): boolean {
  return BESPOKE_SECTION_IDS.has(section.id);
}

function isIndexSection(section: SectionDef): boolean {
  return !section.hidden;
}

const SECTIONS_BY_GROUP = new Map<SettingsGroup, Array<SectionDef>>();
for (const section of SECTIONS) {
  if (!isIndexSection(section)) continue;
  const list = SECTIONS_BY_GROUP.get(section.group) ?? [];
  list.push(section);
  SECTIONS_BY_GROUP.set(section.group, list);
}

const _GROUP_BY_PATH = new Map<string, SettingsGroup>(
  SECTIONS.map((section) => [section.path, section.group]),
);
const SECTION_BY_PATH = new Map<string, SectionDef>(
  SECTIONS.map((section) => [section.path, section]),
);

export function sectionForPath(path: string): SectionDef | undefined {
  return SECTION_BY_PATH.get(path);
}

const SECTION_BY_ID = new Map<string, SectionDef>(
  SECTIONS.map((section) => [section.id, section]),
);

export function sectionForId(id: string): SectionDef | undefined {
  return SECTION_BY_ID.get(id);
}

interface SettingsMasterGroup {
  group: SettingsGroup;
  label: string | null;
  sections: Array<SectionDef>;
}

export const SETTINGS_MASTER_GROUPS: Array<SettingsMasterGroup> =
  SETTINGS_GROUP_ORDER.flatMap((group) => {
    const sections = SECTIONS_BY_GROUP.get(group) ?? [];
    if (sections.length === 0) return [];
    return [{ group, label: GROUP_LABELS[group], sections }];
  });
