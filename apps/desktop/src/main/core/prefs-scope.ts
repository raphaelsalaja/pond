import { existsSync } from "node:fs";
import {
  DEFAULT_PREFS,
  PrefsSchema,
  textSizeFromLegacyZoom,
} from "@pond/schema/db";
import type {
  DeepPartial,
  Prefs,
  PrefsPatchDeep,
  StoredPrefsEnvelope,
} from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import { z } from "zod";
import { readBundleJson, writeBundleJson } from "../lib/library-config";
import { UNBOUND_LIBRARY_ID } from "../lib/library-id";
import { libraryId, resolvePaths } from "../paths";
import type { StoredDownloads } from "./download-prefs";

const POND_PREF_KEYS = [
  "folderRules",
  "folderViews",
  "fileRing",
  "savedViewViews",
  "preferences",
  "sourcesView",
  "sync",
  "storage",
  "trash",
  "inbox",
  "inboxDisplay",
  "ai",
  "tagPicker",
  "allTags",
  "saveRecents",
  "notices",
  "noteDock",
] as const satisfies ReadonlyArray<keyof Prefs>;

type PondPrefKey = (typeof POND_PREF_KEYS)[number];
type AppPrefKey = Exclude<keyof Prefs, PondPrefKey>;

export type PondPrefs = Pick<Prefs, PondPrefKey>;
export type AppPrefs = Pick<Prefs, AppPrefKey>;

export interface StoredPrefs {
  version: 3;
  app: DeepPartial<AppPrefs>;
  pending: DeepPartial<PondPrefs> | null;
}

const APP_PREF_KEYS = [
  "viewer",
  "shortcuts",
  "window",
  "system",
  "quickCapture",
  "autoImport",
  "sidebar",
  "feedback",
  "api",
  "updates",
  "setup",
  "agent",
  "search",
  "extension",
  "folderAppearance",
  "folderTemplates",
  "canvas",
] as const satisfies ReadonlyArray<AppPrefKey>;

const _DEFAULT_APP_PREFS: AppPrefs = pickPrefs(DEFAULT_PREFS, APP_PREF_KEYS);
const _DEFAULT_POND_PREFS: PondPrefs = pickPrefs(DEFAULT_PREFS, POND_PREF_KEYS);

export function currentLibraryId(): string {
  return libraryId();
}

export function isUnboundLibraryId(libraryId: string): boolean {
  return libraryId === UNBOUND_LIBRARY_ID;
}

function isStoredSlice(value: unknown): value is PrefsPatchDeep {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const StoredSliceSchema = z.custom<PrefsPatchDeep>(isStoredSlice);

export type StoredPrefsInput =
  | StoredPrefsEnvelope
  | string
  | number
  | boolean
  | null
  | undefined;

const StoredPrefsV3Schema = z.object({
  version: z.literal(3),
  app: StoredSliceSchema,
  pending: StoredSliceSchema.nullish(),
});

function storedSlice(value: PrefsPatchDeep | null | undefined): PrefsPatchDeep {
  return value ?? {};
}

function isStoredPrefs(
  stored: StoredPrefsInput,
): stored is StoredPrefsInput & StoredPrefs {
  return StoredPrefsV3Schema.safeParse(stored).success;
}

const LegacyAccessSchema = z.object({
  mcpSearch: z.boolean().catch(true),
  mcpExport: z.boolean().catch(true),
  mcpRemember: z.boolean().catch(false),
  mcpEdit: z.boolean().catch(false),
});

export function normalizeStoredPrefs(stored: StoredPrefsInput): StoredPrefs {
  if (!isStoredPrefs(stored)) return { version: 3, app: {}, pending: null };
  const agent = stored.app.agent;
  if (!agent || agent.mcpAccess) return stored;
  /** Every Library inherits the old switches until its first change on this computer. */
  const legacy = LegacyAccessSchema.parse(agent);
  const defaults = {
    search: legacy.mcpSearch,
    export: legacy.mcpExport,
    remember: legacy.mcpRemember,
    edit: legacy.mcpEdit,
  };
  return {
    version: 3,
    pending: stored.pending,
    app: {
      ...stored.app,
      agent: PrefsSchema.parse({
        agent: { ...agent, mcpAccess: { defaults, libraries: {} } },
      }).agent,
    },
  };
}

/**
 * A slice stored before Pond watched several folders holds one `{ enabled, path, mode }`
 * and no `folders`. It goes to the schema whole, which turns it into a list.
 */
function mergeAutoImport(
  base: Prefs["autoImport"],
  patch: DeepPartial<Prefs["autoImport"]> | undefined,
): DeepPartial<Prefs["autoImport"]> {
  if (!patch) return base;
  const legacy =
    patch.folders === undefined &&
    ("path" in patch || "enabled" in patch || "mode" in patch);
  return legacy ? patch : { ...base, ...patch };
}

/** The first Text Size pass stored a percentage. Rewrite it before defaults fill in the new pixel field. */
function migrateLegacyTextSize(prefs: DeepPartial<Prefs>): DeepPartial<Prefs> {
  const windowPrefs = prefs.window;
  if (
    !windowPrefs ||
    windowPrefs.textSize !== undefined ||
    !("textZoom" in windowPrefs)
  ) {
    return prefs;
  }
  const legacy = z
    .number()
    .int()
    .min(80)
    .max(150)
    .safeParse(windowPrefs.textZoom);
  if (!legacy.success) return prefs;
  return {
    ...prefs,
    window: { ...windowPrefs, textSize: textSizeFromLegacyZoom(legacy.data) },
  };
}

/** Merges field by field, so changing one folder's zoom keeps the order another Mac just gave it. */
function mergeEntries<T extends object, P extends object>(
  base: Record<string, T>,
  patch: Record<string, P | undefined> = {},
) {
  const changed = Object.entries(patch).map(
    ([id, entry]) => [id, { ...base[id], ...entry }] as const,
  );
  return { ...base, ...Object.fromEntries(changed) };
}

function mergeAll(base: Prefs, rawPatch: DeepPartial<Prefs>): Prefs {
  const patch = migrateLegacyTextSize(rawPatch);
  return PrefsSchema.parse({
    shortcuts: { ...base.shortcuts, ...patch.shortcuts },
    viewer: { ...base.viewer, ...patch.viewer },
    folderViews: mergeEntries(base.folderViews, patch.folderViews),
    folderAppearance: { ...base.folderAppearance, ...patch.folderAppearance },
    folderTemplates: { ...base.folderTemplates, ...patch.folderTemplates },
    fileRing: { ...base.fileRing, ...patch.fileRing },
    savedViewViews: mergeEntries(base.savedViewViews, patch.savedViewViews),
    folderRules: { ...base.folderRules, ...patch.folderRules },
    preferences: { ...base.preferences, ...patch.preferences },
    trash: { ...base.trash, ...patch.trash },
    inbox: {
      ...base.inbox,
      ...patch.inbox,
      channels: { ...base.inbox.channels, ...patch.inbox?.channels },
    },
    inboxDisplay: { ...base.inboxDisplay, ...patch.inboxDisplay },
    canvas: { ...base.canvas, ...patch.canvas },
    window: { ...base.window, ...patch.window },
    system: { ...base.system, ...patch.system },
    quickCapture: { ...base.quickCapture, ...patch.quickCapture },
    autoImport: mergeAutoImport(base.autoImport, patch.autoImport),
    sidebar: {
      ...base.sidebar,
      ...patch.sidebar,
      destinations: {
        ...base.sidebar.destinations,
        ...patch.sidebar?.destinations,
      },
    },
    feedback: {
      ...base.feedback,
      ...patch.feedback,
      sounds: { ...base.feedback.sounds, ...patch.feedback?.sounds },
      notifications: {
        ...base.feedback.notifications,
        ...patch.feedback?.notifications,
      },
    },
    tagPicker: { ...base.tagPicker, ...patch.tagPicker },
    search: {
      ...base.search,
      ...patch.search,
      scopes: { ...base.search.scopes, ...patch.search?.scopes },
    },
    allTags: { ...base.allTags, ...patch.allTags },
    sourcesView: { ...base.sourcesView, ...patch.sourcesView },
    api: { ...base.api, ...patch.api },
    updates: { ...base.updates, ...patch.updates },
    setup: { ...base.setup, ...patch.setup },
    sync: { ...base.sync, ...patch.sync },
    storage: { ...base.storage, ...patch.storage },
    ai: { ...base.ai, ...patch.ai },
    agent: {
      ...base.agent,
      ...patch.agent,
      mcpAccess: {
        defaults:
          patch.agent?.mcpAccess?.defaults ?? base.agent.mcpAccess.defaults,
        libraries: mergeEntries(
          base.agent.mcpAccess.libraries,
          patch.agent?.mcpAccess?.libraries,
        ),
      },
    },
    saveRecents: { ...base.saveRecents, ...patch.saveRecents },
    notices: { ...base.notices, ...patch.notices },
    noteDock: { ...base.noteDock, ...patch.noteDock },
    extension: {
      ...base.extension,
      ...patch.extension,
      enabled: { ...base.extension.enabled, ...patch.extension?.enabled },
      likes: { ...base.extension.likes, ...patch.extension?.likes },
    },
  });
}

export function mergePrefs(
  app: DeepPartial<AppPrefs>,
  pond: DeepPartial<PondPrefs>,
): Prefs {
  return mergeAll(mergeAll(DEFAULT_PREFS, app), splitPrefsPatch(pond).pond);
}

export function mergePondSlice(
  base: DeepPartial<PondPrefs>,
  patch: DeepPartial<PondPrefs> = {},
): PondPrefs {
  return pickPrefs(
    mergeAll(mergeAll(DEFAULT_PREFS, base), patch),
    POND_PREF_KEYS,
  );
}

export function mergeAppSlice(
  base: DeepPartial<AppPrefs>,
  patch: DeepPartial<AppPrefs> = {},
): AppPrefs {
  return pickPrefs(
    mergeAll(mergeAll(DEFAULT_PREFS, base), patch),
    APP_PREF_KEYS,
  );
}

function withoutIds<T>(
  record: Record<string, T> | undefined,
  drop: ReadonlySet<string>,
): Record<string, T> | undefined {
  return (
    record &&
    Object.fromEntries(Object.entries(record).filter(([id]) => !drop.has(id)))
  );
}

/** Removes folders' view settings and Auto-Tags, which a merge patch can only add to. */
export function withoutFolderPrefs(
  slice: DeepPartial<PondPrefs>,
  ids: ReadonlyArray<string>,
): DeepPartial<PondPrefs> {
  const drop = new Set(ids);
  return {
    ...slice,
    folderViews: withoutIds(slice.folderViews, drop),
    folderRules: withoutIds(slice.folderRules, drop),
  };
}

/** The Library's download settings sit beside its preferences in `settings.json`. */
const DOWNLOADS_KEY = "downloads";

const BundleSettingsSchema = z.record(z.string(), z.json());

type BundleSettings = z.infer<typeof BundleSettingsSchema>;

function readBundleSettings(): BundleSettings | null {
  const paths = resolvePaths();
  if (!existsSync(paths.settingsFile)) {
    return null;
  }
  const read = readBundleJson(paths.settingsFile, paths.backupDir);
  const parsed = BundleSettingsSchema.safeParse(read?.data);
  return parsed.success ? parsed.data : null;
}

/** Whether `settings.json` is there and parses, without falling back to a backup. */
export function hasReadableBundlePrefs(): boolean {
  const read = readBundleJson(resolvePaths().settingsFile);
  return BundleSettingsSchema.safeParse(read?.data).success;
}

/**
 * Returns null until the Library has preferences of its own, so they are seeded
 * even when an earlier step wrote only its download settings.
 */
export function readBundlePondPrefs(): DeepPartial<PondPrefs> | null {
  const settings = readBundleSettings();
  if (!settings) return null;
  const { [DOWNLOADS_KEY]: downloads, ...prefs } = settings;
  if (downloads !== undefined && Object.keys(prefs).length === 0) return null;
  const slice = StoredSliceSchema.safeParse(prefs);
  return slice.success ? storedSlice(slice.data) : null;
}

export function writeBundlePondPrefs(slice: DeepPartial<PondPrefs>): void {
  const downloads = readBundleSettings()?.[DOWNLOADS_KEY];
  writeBundleJson(
    resolvePaths().settingsFile,
    downloads === undefined ? slice : { ...slice, [DOWNLOADS_KEY]: downloads },
  );
}

export type BundleDownloads =
  | { state: "missing" }
  | { state: "unseeded" }
  | { state: "stored"; downloads: JsonValue };

export function readBundleDownloads(): BundleDownloads {
  const settings = readBundleSettings();
  if (!settings) return { state: "missing" };
  const downloads = settings[DOWNLOADS_KEY];
  return downloads === undefined
    ? { state: "unseeded" }
    : { state: "stored", downloads };
}

export function writeBundleDownloads(downloads: StoredDownloads): void {
  writeBundleJson(resolvePaths().settingsFile, {
    ...readBundleSettings(),
    [DOWNLOADS_KEY]: downloads,
  });
}

export interface SplitPrefsPatch {
  app: DeepPartial<AppPrefs>;
  pond: DeepPartial<PondPrefs>;
}

export function splitPrefsPatch(patch: DeepPartial<Prefs>): SplitPrefsPatch {
  const pond: DeepPartial<PondPrefs> = {};
  const app: DeepPartial<AppPrefs> = {};
  for (const key of POND_PREF_KEYS) {
    if (patch[key] !== undefined) assignSlice(pond, key, patch[key]);
  }
  for (const key of APP_PREF_KEYS) {
    if (patch[key] !== undefined) assignSlice(app, key, patch[key]);
  }
  return { app, pond };
}

function assignSlice<T extends object, K extends keyof Prefs>(
  target: T,
  key: K,
  value: DeepPartial<Prefs>[K],
): void {
  Object.assign(target, { [key]: value });
}

function pickPrefs<K extends keyof Prefs>(
  prefs: Prefs,
  keys: ReadonlyArray<K>,
): Pick<Prefs, K> {
  const out: Partial<Pick<Prefs, K>> = {};
  for (const key of keys) {
    out[key] = prefs[key];
  }
  if (!hasPickedKeys(out, keys)) {
    throw new Error("Picked preferences are missing a key");
  }
  return out;
}

function hasPickedKeys<K extends keyof Prefs>(
  value: Partial<Pick<Prefs, K>>,
  keys: ReadonlyArray<K>,
): value is Pick<Prefs, K> {
  return keys.every((key) => Object.hasOwn(value, key));
}
