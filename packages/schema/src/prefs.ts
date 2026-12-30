import { z } from "zod";
import { ExtensionSettingsSchema } from "./browser-extension";
import { FileRingPrefsSchema } from "./file-ring";
import {
  FolderAppearancePrefsSchema,
  FolderPresentationSchema,
} from "./folder-presentation";
import { FolderRulesSchema } from "./folder-rules";
import { FolderTemplatePrefsSchema } from "./folder-templates";
import { DEFAULT_INBOX_CHANNELS } from "./inbox";
import {
  DEFAULT_APP_ICON,
  DEFAULT_DARK_PRESET_ID,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_PRESET_ID,
  DEFAULT_LIGHT_THEME,
  DEFAULT_SOURCE_METRICS,
  DEFAULT_SYNC_CRON,
} from "./prefs.types";
import type {
  SourceMetricDisplay,
  SyncAccounts,
  SyncWatches,
  ThemeAppearance,
  WindowBounds,
} from "./prefs.types";
import { SavedViewPresentationSchema } from "./saved-view-presentation";
import { isSource } from "./sources";
import { ViewerPrefsSchema } from "./viewer-prefs";

export * from "./prefs.types";

/** The default accent before #0090FF. Nobody could pick it apart from the default, so a theme still holding it moves to the new one. */
const LEGACY_DEFAULT_ACCENT = "#5e6ad2";

const themeDefSchema = (fallback: typeof DEFAULT_LIGHT_THEME) =>
  z
    .object({
      accent: z.string(),
      background: z.string(),
      foreground: z.string(),
      contrast: z.number(),
    })
    .transform((def) =>
      def.accent.trim().toLowerCase() === LEGACY_DEFAULT_ACCENT
        ? { ...def, accent: fallback.accent }
        : def,
    )
    .catch(fallback);

const lightThemeDefSchema = themeDefSchema(DEFAULT_LIGHT_THEME);

const darkThemeDefSchema = themeDefSchema(DEFAULT_DARK_THEME);

const preferences = z.object({
  appearance: z
    .enum(["system", "light", "dark"])
    .catch("system" satisfies ThemeAppearance),
  lightPresetId: z.string().catch(DEFAULT_LIGHT_PRESET_ID),
  darkPresetId: z.string().catch(DEFAULT_DARK_PRESET_ID),
  light: lightThemeDefSchema.catch(DEFAULT_LIGHT_THEME),
  dark: darkThemeDefSchema.catch(DEFAULT_DARK_THEME),
  reduceMotion: z.enum(["system", "always", "never"]).catch("system"),
  fontRoundness: z.number().min(0).max(100).catch(25),
  fontOpticalSizeAuto: z.boolean().catch(true),
  fontOpticalSize: z.number().min(14).max(32).catch(14),
  tweetCover: z.enum(["media", "screenshot"]).catch("media"),
  soundsEnabled: z.boolean().catch(true),
});

export const SIDEBAR_DESTINATIONS = [
  "all",
  "inbox",
  "uncategorized",
  "untagged",
  "recentlyAdded",
  "recentlyUsed",
  "tags",
  "random",
  "splitPosts",
  "notes",
  "trash",
  "sources",
  "downloads",
] as const;

export type SidebarDestination = (typeof SIDEBAR_DESTINATIONS)[number];

const LOCKED_SIDEBAR_DESTINATIONS = [
  "all",
  "trash",
] as const satisfies ReadonlyArray<SidebarDestination>;

export function isLockedSidebarDestination(
  destination: SidebarDestination,
): boolean {
  return LOCKED_SIDEBAR_DESTINATIONS.some((locked) => locked === destination);
}

export const SIDEBAR_SECTIONS = [
  "smartFolders",
  "fish",
  "canvases",
  "folders",
  "explore",
] as const;

export type SidebarSection = (typeof SIDEBAR_SECTIONS)[number];

export const SIDEBAR_BADGE_STYLES = ["count", "none"] as const;

export type SidebarBadgeStyle = (typeof SIDEBAR_BADGE_STYLES)[number];

const SidebarBadgeStyleSchema = z.enum(SIDEBAR_BADGE_STYLES);

function isSidebarDestination(value: string): value is SidebarDestination {
  return SIDEBAR_DESTINATIONS.some((destination) => destination === value);
}

export function normalizeSidebarDestinationOrder(
  order: ReadonlyArray<SidebarDestination>,
): Array<SidebarDestination> {
  const unique = [...new Set(order)];
  for (const [defaultIndex, destination] of SIDEBAR_DESTINATIONS.entries()) {
    if (unique.includes(destination)) continue;
    let insertionIndex = 0;
    for (let index = defaultIndex - 1; index >= 0; index -= 1) {
      const candidate = SIDEBAR_DESTINATIONS[index];
      if (candidate && unique.includes(candidate)) {
        insertionIndex = unique.indexOf(candidate) + 1;
        break;
      }
    }
    unique.splice(insertionIndex, 0, destination);
  }
  return unique;
}

const sidebar = z.object({
  badgeStyle: SidebarBadgeStyleSchema.catch("count"),
  /** Unknown keys are dropped so a retired destination never resets the rest. */
  badgeOverrides: z
    .record(z.string(), SidebarBadgeStyleSchema)
    .catch({})
    .transform((overrides) => {
      const known: Partial<Record<SidebarDestination, SidebarBadgeStyle>> = {};
      for (const [destination, style] of Object.entries(overrides))
        if (isSidebarDestination(destination)) known[destination] = style;
      return known;
    }),
  order: z
    .array(z.string())
    .catch([...SIDEBAR_DESTINATIONS])
    .transform((order) =>
      normalizeSidebarDestinationOrder(order.filter(isSidebarDestination)),
    ),
  doubleClickBehavior: z.enum(["open", "expand-collapse"]).catch("open"),
  sections: z
    .object({
      smartFolders: z.boolean().catch(true),
      fish: z.boolean().catch(true),
      canvases: z.boolean().catch(true),
      folders: z.boolean().catch(true),
      explore: z.boolean().catch(true),
    })
    .catch({
      smartFolders: true,
      fish: true,
      canvases: true,
      folders: true,
      explore: true,
    }),
  destinations: z
    .object({
      all: z.boolean().catch(true),
      inbox: z.boolean().catch(true),
      uncategorized: z.boolean().catch(true),
      untagged: z.boolean().catch(true),
      recentlyAdded: z.boolean().catch(true),
      recentlyUsed: z.boolean().catch(true),
      tags: z.boolean().catch(true),
      random: z.boolean().catch(true),
      splitPosts: z.boolean().catch(true),
      notes: z.boolean().catch(true),
      trash: z.boolean().catch(true),
      downloads: z.boolean().catch(true),
      sources: z.boolean().catch(true),
    })
    .catch({
      all: true,
      inbox: true,
      uncategorized: true,
      untagged: true,
      recentlyAdded: true,
      recentlyUsed: true,
      tags: true,
      random: true,
      splitPosts: true,
      notes: true,
      trash: true,
      downloads: true,
      sources: true,
    })
    .transform((destinations) => ({
      ...destinations,
      ...Object.fromEntries(
        LOCKED_SIDEBAR_DESTINATIONS.map((destination) => [destination, true]),
      ),
    })),
});

const feedback = z.object({
  sounds: z
    .object({
      interface: z.boolean().catch(true),
      saveDeletion: z.boolean().catch(true),
      folderDeletion: z.boolean().catch(true),
    })
    .catch({
      interface: true,
      saveDeletion: true,
      folderDeletion: true,
    }),
  notifications: z
    .object({
      saveDeletion: z.boolean().catch(false),
      folderDeletion: z.boolean().catch(false),
      extensionCapture: z.boolean().catch(true),
      autoImport: z.boolean().catch(true),
    })
    .catch({
      saveDeletion: false,
      folderDeletion: false,
      extensionCapture: true,
      autoImport: true,
    }),
});

const trash = z.object({
  autoEmptyDays: z.number().nullable().catch(null),
});

/** Defaults a new Canvas starts with; each Canvas keeps its own copy afterwards. */
const canvas = z.object({
  grid: z.boolean().catch(true),
  /** New Saves show only their image. */
  hideDetails: z.boolean().catch(false),
  /** New Saves take their image's shape instead of the default card. */
  originalAspect: z.boolean().catch(false),
  /** New Saves keep their shape while resized. */
  lockAspect: z.boolean().catch(false),
});

const inbox = z.object({
  /** Off stops new Saves entering the Inbox from every path; Saves already there stay. */
  enabled: z.boolean().catch(true),
  channels: z
    .object({
      captures: z.boolean().catch(DEFAULT_INBOX_CHANNELS.captures),
      sync: z.boolean().catch(DEFAULT_INBOX_CHANNELS.sync),
      watches: z.boolean().catch(DEFAULT_INBOX_CHANNELS.watches),
      imports: z.boolean().catch(DEFAULT_INBOX_CHANNELS.imports),
    })
    .catch({ ...DEFAULT_INBOX_CHANNELS }),
});

export const INBOX_ORDERINGS = ["newest", "priority"] as const;
export const INBOX_GROUPINGS = ["none", "type", "source", "date"] as const;

const inboxDisplay = z.object({
  ordering: z.enum(INBOX_ORDERINGS).catch("newest"),
  groupBy: z.enum(INBOX_GROUPINGS).catch("none"),
  unreadFirst: z.boolean().catch(false),
  unreadOnly: z.boolean().catch(false),
});

export const WINDOW_MATERIALS = [
  "sidebar",
  "under-window",
  "hud",
  "popover",
  "menu",
] as const;

export type WindowMaterial = (typeof WINDOW_MATERIALS)[number];

export const TEXT_SIZE_MIN = 11;
export const TEXT_SIZE_DEFAULT = 13;
export const TEXT_SIZE_MAX = 18;
export const TEXT_SIZE_PRESETS: ReadonlyArray<number> = Array.from(
  { length: TEXT_SIZE_MAX - TEXT_SIZE_MIN + 1 },
  (_, index) => TEXT_SIZE_MIN + index,
);

/** How far Text Size scales text, icons and rows from their default. Rounded so CSS and row math agree. */
export function textSizeScale(textSize: number): number {
  return Number((textSize / TEXT_SIZE_DEFAULT).toFixed(4));
}

/** Body text size in pixels. Text Size saved as a percentage by the first pass becomes the nearest body size. */
export function textSizeFromLegacyZoom(textZoom: number): number {
  return Math.min(
    TEXT_SIZE_MAX,
    Math.max(TEXT_SIZE_MIN, Math.round((textZoom / 100) * TEXT_SIZE_DEFAULT)),
  );
}

const windowSlice = z.object({
  closeToTray: z.boolean().catch(false),
  launchHidden: z.boolean().catch(false),
  restorePosition: z.boolean().catch(true),
  bounds: z.custom<WindowBounds | null>().default(null),
  startupPage: z
    .enum(["continue", "library", "sources", "trash", "settings"])
    .catch("continue"),
  appIcon: z.string().min(1).catch(DEFAULT_APP_ICON),
  appIconMatchesLibrary: z.boolean().catch(false),
  interfaceZoom: z.number().int().min(50).max(200).catch(100),
  textSize: z
    .number()
    .int()
    .min(TEXT_SIZE_MIN)
    .max(TEXT_SIZE_MAX)
    .catch(TEXT_SIZE_DEFAULT),
  translucent: z.boolean().catch(true),
  translucentMaterial: z.enum(WINDOW_MATERIALS).catch("sidebar"),
  translucentTint: z.number().int().min(0).max(100).catch(60),
});

/** The interface languages Pond ships. `system` follows the operating system's preferred languages. */
export const INTERFACE_LANGUAGES = ["system", "en", "zh-CN", "ko"] as const;

export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number];

const system = z.object({
  language: z.enum(INTERFACE_LANGUAGES).catch("system"),
  fetchOnThisDevice: z.boolean().catch(true),
  processOnThisDevice: z.boolean().catch(true),
  proxyMode: z.enum(["system", "direct", "manual"]).catch("system"),
  proxyUrl: z.string().catch(""),
  hardwareAcceleration: z.boolean().catch(true),
  dockVisibility: z.enum(["automatic", "always"]).catch("automatic"),
});

/**
 * Where a folder that isn't on this computer gets its files: an iCloud Shared
 * Album open to anyone with its link, or a Google Drive folder Pond signs in to read.
 */
export const RemoteFolderSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("icloud-album"),
    album: z.string().min(1),
    /** An album from before iOS 27, which Apple serves from other servers. */
    legacy: z.boolean().catch(false),
    /** The album's name when Pond last read it. */
    name: z.string().nullable().catch(null),
  }),
  z.object({
    kind: z.literal("google-drive"),
    folder: z.string().min(1),
    name: z.string().nullable().catch(null),
  }),
]);

export type RemoteFolder = z.infer<typeof RemoteFolderSchema>;

export const WatchedFolderSchema = z.object({
  /** Stays the same for the folder's life, so rules and history can point at it. */
  id: z.string().min(1),
  path: z.string().min(1),
  enabled: z.boolean().catch(true),
  mode: z.enum(["copy", "move"]).catch("copy"),
  /** The nickname shown in place of the folder's name. */
  label: z.string().trim().min(1).max(80).nullable().catch(null),
  /** Set on a folder added from a link. Its `path` is then that link, not a folder on disk. */
  remote: RemoteFolderSchema.optional().catch(undefined),
  /**
   * The Library the folder was added in, the only one it imports into. Absent on a folder
   * saved before folders had an owner, until a Library takes it.
   */
  libraryId: z.string().min(1).optional().catch(undefined),
});

export type WatchedFolder = z.infer<typeof WatchedFolderSchema>;

/** The id the one watched folder from before Pond watched several keeps. */
export const LEGACY_WATCHED_FOLDER_ID = "watched-folder";

/**
 * Before Pond watched several folders it stored one `{ enabled, path, mode }`.
 * A value without `folders` still in that shape becomes a list holding that folder.
 */
const autoImport = z
  .object({
    folders: z
      .array(WatchedFolderSchema.nullable().catch(null))
      .catch([])
      .optional(),
    enabled: z.boolean().catch(false),
    path: z.string().catch(""),
    mode: z.enum(["copy", "move"]).catch("copy"),
  })
  .transform(({ folders, enabled, path, mode }) => {
    if (!folders) {
      return {
        folders: path
          ? [{ id: LEGACY_WATCHED_FOLDER_ID, path, enabled, mode, label: null }]
          : [],
      };
    }
    const seen = new Set<string>();
    return {
      folders: folders.filter((folder): folder is WatchedFolder => {
        if (!folder || seen.has(folder.id)) return false;
        seen.add(folder.id);
        return true;
      }),
    };
  });

const quickCapture = z.object({
  menuBarIcon: z.boolean().catch(true),
  menuBarDotSize: z.enum(["small", "medium", "large"]).catch("medium"),
  launchAtLogin: z.boolean().catch(false),
});

const tagPicker = z.object({
  layout: z.enum(["list", "grid"]).catch("list"),
  gridSize: z.enum(["sm", "md", "lg"]).catch("md"),
  showStarred: z.boolean().catch(true),
  showRecently: z.boolean().catch(true),
  showRecommended: z.boolean().catch(true),
  showCounts: z.boolean().catch(true),
  pinned: z.boolean().catch(false),
});

const search = z.object({
  scopes: z
    .object({
      title: z.boolean().catch(true),
      description: z.boolean().catch(true),
      creator: z.boolean().catch(true),
      tags: z.boolean().catch(true),
      notes: z.boolean().catch(true),
      url: z.boolean().catch(true),
      folder: z.boolean().catch(true),
      folderDescription: z.boolean().catch(true),
      extension: z.boolean().catch(true),
      annotation: z.boolean().catch(true),
    })
    .catch({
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
    }),
});

const allTags = z.object({
  layout: z.enum(["list", "grid"]).catch("grid"),
  gridSize: z.enum(["sm", "md", "lg"]).catch("md"),
  showCounts: z.boolean().catch(true),
  sort: z.enum(["name", "count", "recent"]).catch("name"),
  sortDirection: z.enum(["asc", "desc"]).catch("asc"),
});

const sourcesView = z.object({
  metrics: z.custom<Array<string>>().default(DEFAULT_SOURCE_METRICS),
  metricDisplay: z.custom<Record<string, SourceMetricDisplay>>().default({}),
  days: z.number().catch(7),
});

const api = z.object({
  port: z.number().catch(41_610),
  bindAddress: z.enum(["loopback", "lan"]).catch("loopback"),
  allowedOrigins: z.array(z.string()).catch([]),
});

const updates = z.object({
  autoInstall: z.boolean().catch(true),
});

const setup = z.object({
  /** Highest guided setup version finished on this computer; 0 means never. */
  version: z.number().int().min(0).catch(0),
});

export const FetchRecurrenceSchema = z
  .object({
    startDate: z.iso.date(),
    every: z.number().int().min(1).max(999),
    unit: z.enum(["hour", "day", "week", "month"]),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    days: z.array(z.number().int().min(0).max(6)),
  })
  .refine((rule) => rule.unit !== "week" || rule.days.length > 0, {
    message: "Choose at least one weekday",
  });

const sync = z.object({
  /** Accounts for a source this build doesn't know are dropped, so sync never looks up a missing source. */
  accounts: z
    .custom<SyncAccounts>()
    .default({})
    .transform((accounts) => {
      const known: SyncAccounts = {};
      for (const [id, account] of Object.entries(accounts))
        if (isSource(account.source)) known[id] = account;
      return known;
    }),
  watches: z.custom<SyncWatches>().default({}),
  launch: z.boolean().catch(false),
  cron: z
    .object({
      enabled: z.boolean().catch(true),
      intervalHours: z.number().min(1).catch(DEFAULT_SYNC_CRON.intervalHours),
      recurrence: FetchRecurrenceSchema.nullable().optional(),
      calendar: z
        .discriminatedUnion("kind", [
          z.object({
            kind: z.literal("daily"),
            time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          }),
          z.object({
            kind: z.literal("weekly"),
            time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
            days: z.array(z.number().int().min(0).max(6)).min(1),
          }),
        ])
        .nullable()
        .optional(),
    })
    .catch({ ...DEFAULT_SYNC_CRON }),
});

const storage = z.object({
  lastBackup: z
    .object({
      path: z.string(),
      libraryRoot: z.string(),
      completedAt: z.string(),
    })
    .nullable()
    .catch(null),
  guardsEnabled: z.boolean().catch(false),
  maxLibraryGb: z.number().nullable().catch(50),
  warnAtPercent: z.number().catch(80),
  action: z.enum(["warn", "pauseSync", "pauseVideo"]).catch("warn"),
  watchIntervalMinutes: z.number().catch(5),
  /** Missing means on, so libraries saved before this setting still archive web pages. */
  autoArchive: z.boolean().catch(true),
});

export const AgentReasoningSchema = z.enum([
  "provider-default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);
export type AgentReasoning = z.infer<typeof AgentReasoningSchema>;

export const AgentContextChoiceSchema = z.union([
  z.literal("auto"),
  z.number().int().min(4096).max(2_000_000),
]);
export type AgentContextChoice = z.infer<typeof AgentContextChoiceSchema>;

export const AgentModelOptionsSchema = z.object({
  fast: z.boolean().catch(false),
  context: AgentContextChoiceSchema.catch("auto"),
  reasoning: AgentReasoningSchema.catch("provider-default"),
});
export type AgentModelOptions = z.infer<typeof AgentModelOptionsSchema>;

export const AgentRunControlsSchema = z.object({
  fast: z.boolean(),
  contextTokens: z.number().int().min(4096).max(2_000_000),
  reasoning: AgentReasoningSchema,
});
export type AgentRunControls = z.infer<typeof AgentRunControlsSchema>;

const noAccess = { search: false, export: false, remember: false, edit: false };
const libraryAccess = z
  .object({
    search: z.boolean(),
    export: z.boolean(),
    remember: z.boolean(),
    edit: z.boolean(),
  })
  .catch(noAccess);

const agent = z.object({
  userProfile: z.string().max(8000).optional(),
  responseInstructions: z.string().max(8000).optional(),
  languageModel: z.string().catch(""),
  azureResourceName: z.string().catch(""),
  ollamaBaseUrl: z.string().catch("http://127.0.0.1:11434/v1"),
  lmstudioBaseUrl: z.string().catch("http://127.0.0.1:1234/v1"),
  ollamaModelId: z.string().catch("llama3.2"),
  lmstudioModelId: z.string().catch("local"),
  modelIds: z.record(z.string(), z.string()).catch({}),
  modelOptions: z.record(z.string(), AgentModelOptionsSchema).catch({}),
  customModelIds: z.record(z.string(), z.array(z.string())).optional(),
  visibleModelIds: z.record(z.string(), z.array(z.string())).optional(),
  enabledKeys: z.record(z.string(), z.boolean()).catch({}),
  addedProviders: z.array(z.string()).catch([]),
  connectedLocalProviders: z.record(z.string(), z.boolean()).optional(),
  mcpOpen: z.boolean().catch(true),
  mcpAccess: z
    .object({
      defaults: libraryAccess,
      libraries: z.record(z.string(), libraryAccess),
    })
    .catch({ defaults: noAccess, libraries: {} })
    .default({
      defaults: { ...noAccess, search: true, export: true },
      libraries: {},
    }),
});

const ai = z.object({
  semanticSearch: z.boolean().catch(false),
  embedModelId: z.string().catch(""),
  enableCaption: z.boolean().catch(false),
  enableOcr: z.boolean().catch(false),
  enableTranscript: z.boolean().catch(false),
  enableClip: z.boolean().catch(false),
  enableAesthetic: z.boolean().catch(false),
  enableSensitiveContent: z.boolean().catch(false),
  blurSensitiveThumbnails: z.boolean().catch(false),
  enableAutoTitle: z.boolean().catch(false),
  enableSuggestedTags: z.boolean().catch(false),
  mediaUnderstandingMode: z.enum(["florence", "gemma4"]).catch("florence"),
  mediaUnderstandingProvider: z.enum(["ollama", "lmstudio"]).catch("ollama"),
  mediaUnderstandingModelId: z.string().catch("gemma4:e2b"),
  captionModelId: z.string().catch(""),
  clipModelId: z.string().catch(""),
  whisperModelId: z.string().catch(""),
});

const recentSaveVisit = z.object({
  saveId: z.string(),
  visitedAt: z.number(),
});

export type RecentSaveVisit = z.infer<typeof recentSaveVisit>;

const saveRecents = z.object({
  entries: z.array(recentSaveVisit).catch([]),
});

/** The Note docked beside the Library and the pane's width, which come back with the Library. */
const noteDock = z.object({
  noteId: z.string().min(1).nullable().catch(null),
  /** In pixels; `null` keeps the pane's default share of the window. */
  width: z.number().int().positive().nullable().catch(null),
});

const notices = z.object({
  /** One-time notices this library has already shown or skipped. */
  seen: z.array(z.string()).catch([]),
});

const shortcuts = z.object({
  profile: z.enum(["pond", "eagle"]).catch("pond"),
  overrides: z.record(z.string(), z.string()).catch({}),
});

const PrefsObject = z.object({
  folderRules: z.record(z.string(), FolderRulesSchema).catch({}),
  folderViews: z.record(z.string(), FolderPresentationSchema).catch({}),
  folderAppearance: FolderAppearancePrefsSchema.catch(
    FolderAppearancePrefsSchema.parse({}),
  ),
  folderTemplates: FolderTemplatePrefsSchema.catch(
    FolderTemplatePrefsSchema.parse({}),
  ),
  fileRing: FileRingPrefsSchema.catch(FileRingPrefsSchema.parse({})),
  savedViewViews: z.record(z.string(), SavedViewPresentationSchema).catch({}),
  viewer: ViewerPrefsSchema.catch(ViewerPrefsSchema.parse({})),
  shortcuts: shortcuts.catch(shortcuts.parse({})),
  preferences: preferences.catch(preferences.parse({})),
  sidebar: sidebar.catch(sidebar.parse({})),
  feedback: feedback.catch(feedback.parse({})),
  trash: trash.catch(trash.parse({})),
  inbox: inbox.catch(inbox.parse({})),
  inboxDisplay: inboxDisplay.catch(inboxDisplay.parse({})),
  canvas: canvas.catch(canvas.parse({})),
  window: windowSlice.catch(windowSlice.parse({})),
  system: system.catch(system.parse({})),
  quickCapture: quickCapture.catch(quickCapture.parse({})),
  autoImport: autoImport.catch(autoImport.parse({})),
  tagPicker: tagPicker.catch(tagPicker.parse({})),
  search: search.catch(search.parse({})),
  allTags: allTags.catch(allTags.parse({})),
  sourcesView: sourcesView.catch(sourcesView.parse({})),
  api: api.catch(api.parse({})),
  updates: updates.catch(updates.parse({})),
  setup: setup.catch(setup.parse({})),
  sync: sync.catch(sync.parse({})),
  storage: storage.catch(storage.parse({})),
  ai: ai.catch(ai.parse({})),
  agent: agent.catch(agent.parse({})),
  saveRecents: saveRecents.catch(saveRecents.parse({})),
  notices: notices.catch(notices.parse({})),
  noteDock: noteDock.catch(noteDock.parse({})),
  extension: ExtensionSettingsSchema.catch(ExtensionSettingsSchema.parse({})),
});

export type Prefs = z.infer<typeof PrefsObject>;

export const DEFAULT_PREFS: Prefs = PrefsObject.parse({});

export const PrefsSchema = PrefsObject.catch(DEFAULT_PREFS);

export type PrefsPatchDeep = DeepPartial<Prefs>;

export type DeepPartial<T> = T extends object
  ? { [K in keyof T]?: DeepPartial<T[K]> }
  : T;

export interface StoredPrefsEnvelope {
  version: number;
  app: PrefsPatchDeep;
  pending: PrefsPatchDeep | null;
}
