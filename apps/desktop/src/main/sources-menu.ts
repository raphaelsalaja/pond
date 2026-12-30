import { SOURCES, sourceLabel } from "@pond/schema";
import type { Source } from "@pond/schema";
import log from "electron-log/main.js";
import type { MenuActionId } from "../shared/constants";
import { messages } from "../shared/i18n";
import type { ShortcutId } from "../shared/shortcuts";
import { inShownLibrary } from "./core/open-library";

const t = messages("appMenu");

/** Sync pulls in every source's client, so it loads on the first click rather than with the menu at launch. */
const loadSync = () => import("./core/sync");

interface SourceFetches {
  syncAllSources: (options: { trigger: "manual" }) => Promise<void>;
  syncSource: (source: Source, options: { trigger: "manual" }) => Promise<void>;
}

interface MenuFetchDeps {
  inLibrary: (run: () => Promise<void>) => Promise<void>;
  loadSync: () => Promise<SourceFetches>;
}

const liveFetch: MenuFetchDeps = { inLibrary: inShownLibrary, loadSync };

/** Fetches one Source, or all of them. A menu click starts in no Library, so the fetch enters the one shown. */
export async function fetchFromMenu(
  source: Source | null,
  deps: MenuFetchDeps = liveFetch,
): Promise<void> {
  const sync = await deps.loadSync();
  await deps.inLibrary(() =>
    source === null
      ? sync.syncAllSources({ trigger: "manual" })
      : sync.syncSource(source, { trigger: "manual" }),
  );
}

interface SourcesMenuOptions {
  accelerator: (id: ShortcutId) => string | undefined;
  sendMenuAction: (
    id: MenuActionId,
  ) => NonNullable<Electron.MenuItemConstructorOptions["click"]>;
}

export function sourcesSubmenu({
  accelerator,
  sendMenuAction,
}: SourcesMenuOptions): Array<Electron.MenuItemConstructorOptions> {
  const syncItems: Array<Electron.MenuItemConstructorOptions> = SOURCES.filter(
    (source) => source !== "local",
  ).map((source) => ({
    label: t("syncSourceLabel", { source: sourceLabel(source) }),
    click: () => {
      void fetchFromMenu(source).catch((cause: unknown) =>
        log.warn(`[pond menu] sync ${source} failed`, cause),
      );
    },
  }));
  return [
    {
      label: t("syncAllLabel"),
      accelerator: accelerator("sources.sync-all"),
      registerAccelerator: false,
      click: () =>
        void fetchFromMenu(null).catch((cause: unknown) =>
          log.warn("[pond menu] sync all failed", cause),
        ),
    },
    ...syncItems,
    { type: "separator" },
    {
      label: t("syncRefreshAllMetadataLabel"),
      click: sendMenuAction("refresh.all"),
    },
    {
      label: t("syncCancelMetadataRefreshLabel"),
      click: sendMenuAction("refresh.cancel"),
    },
  ];
}
