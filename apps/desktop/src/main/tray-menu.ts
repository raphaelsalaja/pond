import { DEFAULT_PREFS, saves } from "@pond/schema/db";
import { count, isNull } from "drizzle-orm";
import { app, Menu } from "electron";
import { blankDocumentDef } from "../shared/blank-documents";
import { resolveShortcuts } from "../shared/shortcuts";
import { listInstalledBlankDocuments } from "./core/blank-documents";
import { readLibraryIdentity } from "./core/library-identity";
import { readQueueSummary } from "./core/pipeline/queue-summary";
import { getPrefs } from "./core/prefs";
import { inFocusedLibrary } from "./core/window-library";
import { getDb } from "./db";
import { menuAccelerator } from "./lib/menu-accelerator";
import { libraryRoot } from "./paths";
import type { TrayOptions } from "./tray";
import type { TrayDotSize } from "./tray-icon";
import { buildTrayTemplate, trayHeaderLabel } from "./tray-status";
import type {
  TrayAccelerators,
  TrayBlankDocument,
  TrayStatusInput,
} from "./tray-status";

export async function buildMenu(
  opts: TrayOptions,
  inflight: number,
): Promise<{
  menu: Menu;
  tooltip: string;
  ingesting: number;
  inflight: number;
  dotSize: TrayDotSize;
}> {
  const [status, prefs] = await loadTrayContents(inflight);
  const template = buildTrayTemplate(
    status,
    {
      onOpenDownloads: opts.onOpenDownloads,
      onOpenSettings: opts.onOpenSettings ?? opts.onOpenLibrary,
      onMenuAction: opts.onMenuAction,
    },
    {
      version: app.getVersion(),
      accelerators: await loadTrayAccelerators(prefs?.shortcuts),
      blankDocuments: loadTrayBlankDocuments(),
    },
  );
  return {
    menu: Menu.buildFromTemplate(template),
    tooltip: trayHeaderLabel(status),
    ingesting: status.ingesting,
    inflight: status.inflight,
    dotSize:
      prefs?.quickCapture.menuBarDotSize ??
      DEFAULT_PREFS.quickCapture.menuBarDotSize,
  };
}

/** The menu belongs to the app, so only what it shows is read inside a Library: the one whose window was focused last. */
export function loadTrayContents(
  inflight: number,
): Promise<[TrayStatusInput, Awaited<ReturnType<typeof getPrefs>> | null]> {
  return inFocusedLibrary(() =>
    Promise.all([loadTrayStatus(inflight), getPrefs().catch(() => null)]),
  );
}

async function loadTrayStatus(inflight: number): Promise<TrayStatusInput> {
  const db = await getDb().catch(() => null);
  const [activeRow] = db
    ? await db.select({ n: count() }).from(saves).where(isNull(saves.deletedAt))
    : [];
  const queue = db ? await readQueueSummary().catch(() => null) : null;
  return {
    libraryName: await libraryDisplayName(),
    active: Number(activeRow?.n ?? 0),
    ingesting: queue?.progressing ?? 0,
    inflight: queue?.running ?? inflight,
  };
}

async function loadTrayAccelerators(
  shortcuts?: Awaited<ReturnType<typeof getPrefs>>["shortcuts"],
): Promise<TrayAccelerators> {
  const bindings = resolveShortcuts(
    shortcuts ?? { profile: "pond", overrides: {} },
  );
  return {
    newFolder: menuAccelerator(bindings["library.new-folder"]),
    newNote: menuAccelerator(bindings["library.new-note"]),
    newTag: menuAccelerator(bindings["library.new-tag"]),
    newTagGroup: menuAccelerator(bindings["library.new-tag-group"]),
    importFiles: menuAccelerator(bindings["library.import-files"]),
    importFolders: menuAccelerator(bindings["library.import-folders"]),
    importLinks: menuAccelerator(bindings["library.import-links"]),
    rescan: menuAccelerator(bindings["library.rescan"]),
    search: menuAccelerator(bindings["library.search"]),
    sources: menuAccelerator(bindings["nav.sources"]),
    downloads: menuAccelerator(bindings["nav.downloads"]),
    trash: menuAccelerator(bindings["nav.trash"]),
    settings: menuAccelerator(bindings["app.settings"]),
  };
}

function loadTrayBlankDocuments(): Array<TrayBlankDocument> {
  return listInstalledBlankDocuments().flatMap((kind) => {
    const label = blankDocumentDef(kind)?.label;
    return label ? [{ kind, label }] : [];
  });
}

async function libraryDisplayName(): Promise<string> {
  return (await readLibraryIdentity(libraryRoot())).name;
}
