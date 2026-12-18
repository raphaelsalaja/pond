import type { MessageArea } from "../types";

/** The Settings window around each page: its sidebar, search and page names. */
export const settings = {
  dialogLabel: "Settings",
  searchLabel: "Search Settings",
  searchPlaceholder: "Search…",

  workspaceGroupLabel: "Workspace",
  harvestingGroupLabel: "Harvesting",
  intelligenceGroupLabel: "Intelligence",
  connectionsGroupLabel: "Connections",

  generalLabel: "Preferences",
  viewerLabel: "Preview",
  canvasLabel: "Canvas",
  appearanceLabel: "Appearance",
  shortcutsLabel: "Hotkeys",
  libraryLabel: "Library",
  librarySyncLabel: "Sync",
  tagsLabel: "Tags",
  rulesLabel: "Rules",
  healthLabel: "Health",
  storageLabel: "Storage",
  processingLabel: "Processing",
  scheduleLabel: "Schedule",
  downloadsLabel: "Downloads",
  modelsLabel: "Providers",
  personalizationLabel: "Personalization",
  extensionLabel: "Extension",
  localApiLabel: "Local API",
  mcpLabel: "MCP",
  shareLinksLabel: "Share Links",
} as const satisfies MessageArea;
