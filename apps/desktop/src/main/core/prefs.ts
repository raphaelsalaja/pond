import { isDeepStrictEqual } from "node:util";
import type { DeepPartial } from "@pond/schema/db";
import {
  DEFAULT_PREFS,
  settings as settingsTable,
  WatchedFolderSchema,
} from "@pond/schema/db";
import type {
  ImageDownloadSettings,
  Prefs,
  Source,
  VideoDownloadSettings,
  WatchedFolder,
} from "@pond/schema/db";
import type { ExternalSource } from "@pond/schema/sources";
import { eq } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import { IPC } from "../../shared/constants";
import { NO_LIBRARY_ACCESS } from "../../shared/mcp-access";
import { outsideLibrary, visitedLibrary } from "../database/guest";
import { getGlobalDb } from "../db";
import { broadcast } from "../lib/broadcast";
import { createMemoCache } from "../lib/memo-cache";
import {
  normalizeImage,
  normalizeVideo,
  parseLibraryDownloads,
  readDownloadConfig,
  resolveImage,
  resolveVideo,
  sameDownloadConfig,
  storeDownloadConfig,
} from "./download-prefs";
import type { DownloadConfig } from "./download-prefs";
import { prepareGlobalShortcuts } from "./global-shortcuts";
import {
  currentLibraryId,
  hasReadableBundlePrefs,
  isUnboundLibraryId,
  mergeAppSlice,
  mergePondSlice,
  mergePrefs,
  normalizeStoredPrefs,
  readBundleDownloads,
  readBundlePondPrefs,
  splitPrefsPatch,
  withoutFolderPrefs,
  writeBundleDownloads,
  writeBundlePondPrefs,
} from "./prefs-scope";
import type { PondPrefs, StoredPrefs, StoredPrefsInput } from "./prefs-scope";
import {
  claimFolders,
  libraryFolders,
  withLibraryFolders,
} from "./watched-folders";

interface SettingsCache extends DownloadConfig {
  libraryId: string;
  prefs: Prefs;
}

const WatchedFoldersSchema = z.array(WatchedFolderSchema);

const settingsCache = createMemoCache<SettingsCache>(fetchSettings);
const prefsListeners = new Set<(prefs: Prefs) => void>();

export function subscribePrefs(listener: (prefs: Prefs) => void): () => void {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

/** The Library whose watched folders are shown, or null while the open folder has no id yet. */
function folderOwner(libraryId: string): string | null {
  return isUnboundLibraryId(libraryId) ? null : libraryId;
}

/**
 * This computer keeps one list of watched folders for all its Libraries. The preferences
 * handed out hold only the open Library's, so a folder imports nowhere else.
 */
function libraryPrefs(
  stored: StoredPrefs,
  pond: Parameters<typeof mergePrefs>[1],
  libraryId: string,
): Prefs {
  const prefs = mergePrefs(stored.app, pond);
  return {
    ...prefs,
    autoImport: {
      folders: libraryFolders(prefs.autoImport.folders, folderOwner(libraryId)),
    },
  };
}

export function invalidatePrefs(): void {
  settingsCache.invalidate();
}

/** Switcher access is app-wide. Reading it must never seed preferences in the selected Library. */
export async function readAgentPrefs() {
  return mergePrefs(normalizeStoredPrefs(await readRawStoredPrefs()).app, {})
    .agent;
}

async function fetchSettings(): Promise<SettingsCache> {
  const libraryId = currentLibraryId();
  const db = await getGlobalDb();
  const rows = await db
    .select({
      prefs: settingsTable.prefs,
      videoDownload: settingsTable.videoDownload,
      imageDownload: settingsTable.imageDownload,
    })
    .from(settingsTable)
    .where(eq(settingsTable.id, "singleton"));
  const row = rows[0];
  const stored = normalizeStoredPrefs(row?.prefs);
  if (!isSameStored(row?.prefs, stored)) {
    await persistStoredPrefs(stored);
  }
  const device = readDownloadConfig({
    video: row?.videoDownload,
    image: row?.imageDownload,
  });
  if (visitedLibrary()) {
    return {
      libraryId,
      prefs: libraryPrefs(stored, readBundlePondPrefs() ?? {}, libraryId),
      ...visitedDownloads(device),
    };
  }
  const pond = await resolvePondSlice(stored, libraryId);
  return {
    libraryId,
    prefs: libraryPrefs(stored, pond, libraryId),
    ...(await resolveLibraryDownloads(device, libraryId)),
  };
}

/**
 * Download settings belong to the Library, so every computer that opens it
 * fetches the same way. `global.db` keeps this computer's copy of the last ones
 * it used: they seed a Library that has none yet (one made before downloads
 * moved, or written by an older Pond) and stand in while no Library is open or
 * its `settings.json` can't be read.
 */
async function resolveLibraryDownloads(
  device: DownloadConfig,
  libraryId: string,
): Promise<DownloadConfig> {
  if (isUnboundLibraryId(libraryId)) return device;

  let bundle: ReturnType<typeof readBundleDownloads>;
  try {
    bundle = readBundleDownloads();
  } catch (error) {
    log.debug("[pond prefs] Library download settings unavailable", {
      error: error instanceof Error ? error.message : "unknown error",
    });
    return device;
  }
  if (bundle.state === "missing") return device;
  if (bundle.state === "unseeded") {
    try {
      writeBundleDownloads(storeDownloadConfig(device));
    } catch (error) {
      log.warn("[pond prefs] seeding Library download settings failed", error);
    }
    return device;
  }

  const library = parseLibraryDownloads(bundle.downloads);
  if (!sameDownloadConfig(library, device)) {
    try {
      await persistDeviceDownloads(library);
    } catch (error) {
      log.warn("[pond prefs] copying Library download settings failed", error);
    }
  }
  return library;
}

/**
 * The download settings of a Library this process visits or shows in a second window: its
 * own, read fresh. This computer's copy stands in only while the Library has none, and is
 * never written from here, since it is the copy the first window's Library is seeded from.
 */
function visitedDownloads(device: DownloadConfig): DownloadConfig {
  try {
    const bundle = readBundleDownloads();
    return bundle.state === "stored"
      ? parseLibraryDownloads(bundle.downloads)
      : device;
  } catch (error) {
    log.debug("[pond prefs] Library download settings unavailable", {
      error: error instanceof Error ? error.message : "unknown error",
    });
    return device;
  }
}

async function persistDeviceDownloads(config: DownloadConfig): Promise<void> {
  const { video: videoDownload, image: imageDownload } =
    storeDownloadConfig(config);
  const db = await getGlobalDb();
  db.insert(settingsTable)
    .values({ id: "singleton", videoDownload, imageDownload })
    .onConflictDoUpdate({
      target: settingsTable.id,
      set: { videoDownload, imageDownload, updatedAt: new Date() },
    })
    .run();
}

async function resolvePondSlice(
  stored: StoredPrefs,
  libraryId: string,
): Promise<DeepPartial<PondPrefs>> {
  if (isUnboundLibraryId(libraryId)) return stored.pending ?? {};

  let bundle: DeepPartial<PondPrefs> | null;
  try {
    bundle = readBundlePondPrefs();
  } catch (error) {
    log.debug("[pond prefs] Library preferences unavailable", {
      error: error instanceof Error ? error.message : "unknown error",
    });
    return stored.pending ?? {};
  }
  if (bundle) return bundle;

  const seed = mergePondSlice(stored.pending ?? {});
  try {
    writeBundlePondPrefs(seed);
  } catch (error) {
    log.warn("[pond prefs] seeding bundle settings.json failed", error);
    return seed;
  }
  if (stored.pending) {
    try {
      await persistStoredPrefs({ ...stored, pending: null });
    } catch (error) {
      log.warn("[pond prefs] clearing pending library prefs failed", error);
    }
  }
  return seed;
}

async function loadSettings(): Promise<SettingsCache> {
  try {
    if (visitedLibrary()) return await fetchSettings();
    const cached = settingsCache.peek();
    const libraryId = currentLibraryId();
    if (cached && cached.libraryId === libraryId) return cached;
    settingsCache.invalidate();
    return await settingsCache.get();
  } catch (error) {
    log.warn("[pond prefs] failed to read settings, using defaults", error);
    return {
      libraryId: currentLibraryId(),
      prefs: {
        ...DEFAULT_PREFS,
        agent: {
          ...DEFAULT_PREFS.agent,
          mcpOpen: false,
          mcpAccess: {
            defaults: NO_LIBRARY_ACCESS,
            libraries: {},
          },
        },
      },
      ...readDownloadConfig({}),
    };
  }
}

function isSameStored(raw: StoredPrefsInput, stored: StoredPrefs): boolean {
  try {
    return JSON.stringify(raw) === JSON.stringify(stored);
  } catch {
    return false;
  }
}

async function persistStoredPrefs(stored: StoredPrefs): Promise<void> {
  const db = await getGlobalDb();
  db.insert(settingsTable)
    .values({
      id: "singleton",
      prefs: stored,
    })
    .onConflictDoUpdate({
      target: settingsTable.id,
      set: { prefs: stored, updatedAt: new Date() },
    })
    .run();
}

export async function getPrefs(): Promise<Prefs> {
  return (await loadSettings()).prefs;
}

export async function getVideoDownloadPrefs(
  source?: Source | null,
): Promise<VideoDownloadSettings> {
  const s = await loadSettings();
  return resolveVideo(s.videoDownload, s.videoSources, source);
}

export async function getImageDownloadPrefs(
  source?: Source | null,
): Promise<ImageDownloadSettings> {
  const s = await loadSettings();
  return resolveImage(s.imageDownload, s.imageSources, source);
}

export async function getDownloadConfig(): Promise<DownloadConfig> {
  const { videoDownload, imageDownload, videoSources, imageSources } =
    await loadSettings();
  return { videoDownload, imageDownload, videoSources, imageSources };
}

let prefsQueue = Promise.resolve();

type PondPrune = (slice: DeepPartial<PondPrefs>) => DeepPartial<PondPrefs>;

function enqueuePrefs<T>(operation: () => Promise<T>): Promise<T> {
  const result = prefsQueue.then(operation);
  prefsQueue = result.then(
    () => {},
    () => {},
  );
  return result;
}

export function setPrefs(patch: DeepPartial<Prefs>): Promise<Prefs> {
  return enqueuePrefs(() => applyPrefs(patch));
}

/** Every folder this computer watches, whichever Library it belongs to. */
export async function readAllWatchedFolders(): Promise<Array<WatchedFolder>> {
  const stored = normalizeStoredPrefs(await readRawStoredPrefs());
  return mergeAppSlice(stored.app).autoImport.folders;
}

/**
 * Gives the open Library the folders named in `ids` that have no owner yet. Nothing else
 * about a folder changes.
 */
export function claimWatchedFolders(ids: ReadonlySet<string>): Promise<void> {
  return enqueuePrefs(async () => {
    const libraryId = currentLibraryId();
    if (isUnboundLibraryId(libraryId) || ids.size === 0) return;
    const current = await loadSettings();
    const before = normalizeStoredPrefs(await readRawStoredPrefs());
    const all = mergeAppSlice(before.app).autoImport.folders;
    const stored = {
      ...before,
      app: mergeAppSlice(before.app, {
        autoImport: { folders: claimFolders(all, libraryId, ids) },
      }),
    };
    await persistStoredPrefs(stored);
    const prefs = {
      ...current.prefs,
      autoImport: libraryPrefs(stored, {}, libraryId).autoImport,
    };
    settingsCache.set({ ...current, prefs });
    notifyPrefsListeners(prefs);
  });
}

export function removeFolderPrefs(ids: ReadonlyArray<string>): Promise<Prefs> {
  return enqueuePrefs(() =>
    applyPrefs({}, (slice) => withoutFolderPrefs(slice, ids)),
  );
}

type FolderView = Prefs["folderViews"][string];

/**
 * Changes one Folder's view from what the Library holds when the change's turn comes,
 * so an order that arrived from another Mac a moment ago is built on, not written over.
 */
export function updateFolderView(
  id: string,
  change: (view: FolderView | undefined) => Promise<Partial<FolderView> | null>,
): Promise<boolean> {
  return enqueuePrefs(async () => {
    const patch = await change((await storedPondPrefs()).folderViews[id]);
    if (!patch) return false;
    await applyPrefs({ folderViews: { [id]: patch } });
    return true;
  });
}

/**
 * Changes the sync settings from what the Library holds when the change's turn comes,
 * so two changes to the Accounts or Watches at once can't write over each other.
 */
export function updateSyncPrefs(
  change: (sync: Prefs["sync"]) => Partial<Prefs["sync"]> | null,
): Promise<boolean> {
  return enqueuePrefs(async () => {
    const patch = change((await storedPondPrefs()).sync);
    if (!patch) return false;
    await applyPrefs({ sync: patch });
    return true;
  });
}

async function storedPondPrefs(): Promise<PondPrefs> {
  if (isUnboundLibraryId(currentLibraryId())) {
    const stored = normalizeStoredPrefs(await readRawStoredPrefs());
    return mergePondSlice(stored.pending ?? {});
  }
  return mergePondSlice(readBundlePondPrefs() ?? {});
}

async function applyPrefs(
  patch: DeepPartial<Prefs>,
  prune?: PondPrune,
): Promise<Prefs> {
  const libraryId = currentLibraryId();
  const current = await loadSettings();
  const { app, pond } = splitPrefsPatch(patch);
  const writesPond = Object.keys(pond).length > 0 || prune !== undefined;

  let stored = normalizeStoredPrefs(await readRawStoredPrefs());

  let pondSlice: PondPrefs;
  if (isUnboundLibraryId(libraryId)) {
    if (writesPond) {
      const pending = stored.pending ?? {};
      stored = {
        ...stored,
        pending: mergePondSlice(prune ? prune(pending) : pending, pond),
      };
    }
    pondSlice = mergePondSlice(stored.pending ?? {});
  } else {
    const base = readBundlePondPrefs() ?? mergePondSlice({});
    pondSlice = mergePondSlice(prune ? prune(base) : base, pond);
  }

  if (Object.keys(app).length > 0) {
    const folders = app.autoImport?.folders;
    stored = {
      ...stored,
      app: mergeAppSlice(
        stored.app,
        folders
          ? {
              ...app,
              autoImport: {
                folders: withLibraryFolders(
                  mergeAppSlice(stored.app).autoImport.folders,
                  folderOwner(libraryId),
                  WatchedFoldersSchema.parse(folders),
                ),
              },
            }
          : app,
      ),
    };
  }
  const merged = libraryPrefs(stored, pondSlice, libraryId);
  const shortcutChange = patch.shortcuts
    ? prepareGlobalShortcuts(merged.shortcuts.overrides)
    : null;
  try {
    if (!isUnboundLibraryId(libraryId) && writesPond) {
      writeBundlePondPrefs(pondSlice);
    }
    await persistStoredPrefs(stored);
    shortcutChange?.commit();
  } catch (error) {
    shortcutChange?.rollback();
    throw error;
  }
  if (visitedLibrary()) {
    /**
     * The cache and the listeners belong to the Library the first window shows. This
     * Library's windows are told, and a change to the app's own settings is read again
     * for the first window's Library, from outside this one.
     */
    broadcast(IPC.prefsChanged, merged);
    if (Object.keys(app).length > 0) {
      outsideLibrary(() => {
        void reloadLibraryPrefs();
      });
    }
    return merged;
  }
  settingsCache.set({
    libraryId,
    prefs: merged,
    videoDownload: current.videoDownload,
    imageDownload: current.imageDownload,
    videoSources: current.videoSources,
    imageSources: current.imageSources,
  });
  notifyPrefsListeners(merged);
  return merged;
}

function notifyPrefsListeners(prefs: Prefs): void {
  for (const listener of prefsListeners) {
    try {
      listener(prefs);
    } catch (error) {
      log.warn("[pond prefs] listener failed", error);
    }
  }
}

/**
 * Applies a `settings.json` that changed on disk, such as one synced from another
 * Mac, and tells listeners. Returns false when nothing differs, which is how Pond's
 * own writes read back, or when the file is still arriving and doesn't parse yet.
 */
export function reloadLibraryPrefs(): Promise<boolean> {
  return enqueuePrefs(async () => {
    if (isUnboundLibraryId(currentLibraryId()) || !hasReadableBundlePrefs()) {
      return false;
    }
    if (visitedLibrary()) {
      /** The cache and the listeners are the first window's Library's: this one's windows are told instead. */
      broadcast(IPC.prefsChanged, (await fetchSettings()).prefs);
      return false;
    }
    const cached = settingsCache.peek();
    const next = await fetchSettings();
    if (isDeepStrictEqual(next, cached)) return false;
    settingsCache.set(next);
    notifyPrefsListeners(next.prefs);
    return true;
  }).catch((cause: unknown) => {
    log.warn("[pond prefs] reloading Library settings failed", cause);
    return false;
  });
}

async function readRawStoredPrefs(): Promise<StoredPrefsInput> {
  const db = await getGlobalDb();
  const rows = await db
    .select({ prefs: settingsTable.prefs })
    .from(settingsTable)
    .where(eq(settingsTable.id, "singleton"));
  return rows[0]?.prefs;
}

/**
 * Reads the Library's download settings again before a change, so a change made
 * on another computer since this one loaded them isn't written over.
 */
async function currentDownloads(): Promise<DownloadConfig> {
  const current = await loadSettings();
  if (isUnboundLibraryId(current.libraryId)) return current;
  const bundle = readBundleDownloads();
  return bundle.state === "stored"
    ? parseLibraryDownloads(bundle.downloads)
    : current;
}

async function writeDownloads(next: DownloadConfig): Promise<void> {
  const stored = storeDownloadConfig(next);
  if (!isUnboundLibraryId(currentLibraryId())) {
    writeBundleDownloads(stored);
  }
  /** This computer's copy and the cache are the first window's Library's. */
  if (visitedLibrary()) return;
  await persistDeviceDownloads(next);
  const cached = settingsCache.peek();
  if (cached) settingsCache.set({ ...cached, ...readDownloadConfig(stored) });
}

export function setVideoDownloadPrefs(
  patch: Partial<VideoDownloadSettings>,
  source?: ExternalSource,
): Promise<void> {
  return enqueuePrefs(async () => {
    const current = await currentDownloads();
    if (source) {
      const videoSources = {
        ...current.videoSources,
        [source]: { ...current.videoSources[source], ...patch },
      };
      await writeDownloads({ ...current, videoSources });
      return;
    }
    const videoDownload = normalizeVideo({
      ...current.videoDownload,
      ...patch,
    });
    await writeDownloads({ ...current, videoDownload });
  });
}

export function setImageDownloadPrefs(
  patch: Partial<ImageDownloadSettings>,
  source?: ExternalSource,
): Promise<void> {
  return enqueuePrefs(async () => {
    const current = await currentDownloads();
    if (source) {
      const imageSources = {
        ...current.imageSources,
        [source]: { ...current.imageSources[source], ...patch },
      };
      await writeDownloads({ ...current, imageSources });
      return;
    }
    const imageDownload = normalizeImage({
      ...current.imageDownload,
      ...patch,
    });
    await writeDownloads({ ...current, imageDownload });
  });
}

export function setSourceDownloadsCustom(
  source: ExternalSource,
  custom: boolean,
): Promise<void> {
  return enqueuePrefs(async () => {
    const current = await currentDownloads();
    const videoSources = { ...current.videoSources };
    const imageSources = { ...current.imageSources };
    if (custom) {
      videoSources[source] ??= {};
      imageSources[source] ??= {};
    } else {
      delete videoSources[source];
      delete imageSources[source];
    }
    await writeDownloads({ ...current, videoSources, imageSources });
  });
}
