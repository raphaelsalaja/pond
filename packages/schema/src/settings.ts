import { sourceLabel } from "./source-ids";
import { DOWNLOAD_SOURCE_IDS } from "./sources/registry";

export type SettingsGroup =
  | "general"
  | "library"
  | "harvesting"
  | "ai"
  | "connections";

export interface SettingsSection {
  id: string;
  path: string;
  label: string;
  group: SettingsGroup;
  hidden?: boolean;
  parent?: string;
}

export const SETTINGS_SECTIONS: ReadonlyArray<SettingsSection> = [
  { id: "general", path: "general", label: "Preferences", group: "general" },
  { id: "viewer", path: "viewer", label: "Preview", group: "general" },
  { id: "canvas", path: "canvas", label: "Canvas", group: "general" },
  {
    id: "appearance",
    path: "appearance",
    label: "Appearance",
    group: "general",
  },
  { id: "shortcuts", path: "shortcuts", label: "Hotkeys", group: "general" },
  { id: "library", path: "library", label: "Library", group: "library" },
  { id: "library-sync", path: "sync", label: "Sync", group: "library" },
  { id: "tags", path: "tags", label: "Tags", hidden: true, group: "library" },
  { id: "rules", path: "rules", label: "Rules", group: "library" },
  { id: "health", path: "health", label: "Health", group: "library" },
  { id: "storage", path: "storage", label: "Storage", group: "library" },
  {
    id: "processing",
    path: "processing",
    label: "Processing",
    group: "library",
  },
  { id: "schedule", path: "schedule", label: "Schedule", group: "harvesting" },
  {
    id: "downloads",
    path: "downloads",
    label: "Downloads",
    group: "harvesting",
  },
  { id: "models", path: "models", label: "Providers", group: "ai" },
  {
    id: "personalization",
    path: "personalization",
    label: "Personalization",
    group: "ai",
  },
  {
    id: "extension",
    path: "extension",
    label: "Extension",
    group: "connections",
  },
  {
    id: "local-api",
    path: "local-api",
    label: "Local API",
    group: "connections",
  },
  { id: "mcp", path: "mcp", label: "MCP", group: "connections" },
  {
    id: "share-links",
    path: "share-links",
    label: "Share Links",
    group: "connections",
  },
  ...DOWNLOAD_SOURCE_IDS.map((source): SettingsSection => ({
    id: `sources-${source}`,
    path: `sources-${source}`,
    label: sourceLabel(source),
    group: "harvesting",
    hidden: true,
    parent: "downloads",
  })),
];

/** A page that moved into another. Old links open the new page at `anchor`. */
export interface SettingsSectionAlias {
  from: string;
  to: string;
  /** Where on the new page the old one lives; none opens the page at the top. */
  anchor?: string;
}

export const SETTINGS_SECTION_ALIASES: ReadonlyArray<SettingsSectionAlias> = [
  { from: "images", to: "downloads", anchor: "images" },
  { from: "videos", to: "downloads", anchor: "videos" },
  { from: "agent-models", to: "models" },
  { from: "backups", to: "storage", anchor: "storage-backups" },
  { from: "sources", to: "downloads", anchor: "site-overrides" },
];

export const SETTINGS_GROUP_ORDER: ReadonlyArray<SettingsGroup> = [
  "general",
  "library",
  "harvesting",
  "ai",
  "connections",
];

export const SETTINGS_GROUP_LABELS = {
  general: null,
  library: "Workspace",
  harvesting: "Harvesting",
  ai: "Intelligence",
  connections: "Connections",
} satisfies Record<SettingsGroup, string | null>;
