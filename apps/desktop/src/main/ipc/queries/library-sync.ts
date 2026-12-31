import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { BrowserWindow, dialog, shell } from "electron";
import { z } from "zod";
import { messages } from "../../../shared/i18n";
import type { LibrarySyncQueryResults } from "../../../shared/library-sync-contracts";
import type { PondSyncQueryResults } from "../../../shared/pond-sync-contracts";
import { cloudDriveAt } from "../../core/library-sync/cloud-drive";
import { librarySyncOff } from "../../core/library-sync/service";
import { inSecondWindowLibrary } from "../../core/open-library";
import { libraryRoot } from "../../paths";
import { ensurePondSuffix } from "./library-location-paths";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

const t = messages("dialogs");

const runtime = () => import("../../core/library-sync/runtime");
const load = async () => (await runtime()).librarySync;
const account = async () => (await runtime()).pondAccount;

const BucketParams = z.object({
  kind: z.literal("bucket").optional(),
  endpoint: z.string().trim(),
  region: z.string().trim().min(1),
  bucket: z.string().trim().min(1),
  accessKeyId: z.string().trim().min(1),
  secretAccessKey: z.string().trim().min(1),
});

const TargetParams = z.union([
  z.object({ kind: z.literal("pond"), library: z.string().trim() }),
  BucketParams,
]);

const SecretParams = z.object({
  bucket: TargetParams,
  secret: z.string().min(1),
  kind: z.enum(["password", "recovery"]),
});

const ok = { ok: true } as const;

async function pickJoinFolder(): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow() ?? undefined;
  const current = libraryRoot();
  const options = {
    title: t("downloadSyncedLibraryTitle"),
    nameFieldLabel: t("libraryNamePrompt"),
    buttonLabel: t("downloadButtonLabel"),
    defaultPath: join(
      current ? dirname(current) : homedir(),
      `${t("syncedLibraryFileName")}.pond`,
    ),
    properties: ["createDirectory" as const],
  };
  const picked = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options);
  return picked.canceled || !picked.filePath
    ? null
    : ensurePondSuffix(picked.filePath);
}

/** iCloud Drive's folder on this Mac, when it's turned on. */
function iCloudDriveFolder(): string | null {
  if (process.platform !== "darwin") return null;
  const folder = join(
    homedir(),
    "Library",
    "Mobile Documents",
    "com~apple~CloudDocs",
  );
  return existsSync(folder) ? folder : null;
}

/** A new folder in iCloud Drive's `Pond` folder for a Library named `name`, numbered if it's taken. */
function iCloudMovePath(drive: string, name: string): string {
  const stem = name.replace(/\.pond$/i, "");
  for (let n = 1; ; n += 1) {
    const path = join(drive, "Pond", n === 1 ? name : `${stem} ${n}.pond`);
    if (!existsSync(path)) return path;
  }
}

export const librarySyncQueries = {
  "librarySync.iCloud": query(
    z.object({}),
    async (): Promise<LibrarySyncQueryResults["librarySync.iCloud"]> => {
      const root = libraryRoot();
      if (!root) return { name: "", inICloud: false, movePath: null };
      const name = basename(root);
      const inICloud = cloudDriveAt(root) === "iCloud Drive";
      const drive = iCloudDriveFolder();
      return {
        name,
        inICloud,
        movePath: drive && !inICloud ? iCloudMovePath(drive, name) : null,
      };
    },
  ),
  /** The iPhone app isn't out yet, so Settings mentions it only when `POND_IPHONE` is set. */
  "librarySync.status": query(
    z.object({}),
    async (): Promise<LibrarySyncQueryResults["librarySync.status"]> => ({
      /** Sync is bound to the first window's Library, so a second window shows it off. */
      ...(inSecondWindowLibrary() ? librarySyncOff() : (await load()).status()),
      offersIPhone: Boolean(process.env["POND_IPHONE"]),
    }),
  ),
  "librarySync.checkBucket": query(TargetParams, async (params) =>
    (await load()).checkBucket(params),
  ),
  "librarySync.create": query(
    z.object({ bucket: TargetParams, password: z.string().min(8) }),
    async (params) => (await load()).create(params.bucket, params.password),
  ),
  "librarySync.connect": query(SecretParams, async (params) =>
    (await load()).connect(params.bucket, params.secret, params.kind),
  ),
  "librarySync.join": query(
    SecretParams,
    async (params): Promise<LibrarySyncQueryResults["librarySync.join"]> => {
      const service = await load();
      const unlocked = await service.unlockOther(
        params.bucket,
        params.secret,
        params.kind,
      );
      if (!unlocked.ok) return unlocked;
      const path = await pickJoinFolder();
      if (!path) return { ok: false, reason: "cancelled" };
      return service.join({
        bucket: params.bucket,
        path,
        libraryId: unlocked.libraryId,
        keys: unlocked.keys,
      });
    },
  ),
  "librarySync.dismissJoin": query(z.object({}), async () => {
    (await load()).dismissJoin();
    return ok;
  }),
  "librarySync.syncNow": query(z.object({}), async () => {
    (await load()).syncNow();
    return ok;
  }),
  "librarySync.pause": query(z.object({}), async () => {
    await (await load()).setPaused(true);
    return ok;
  }),
  "librarySync.resume": query(z.object({}), async () => {
    await (await load()).setPaused(false);
    return ok;
  }),
  "librarySync.pairing": query(
    z.object({}),
    async (): Promise<LibrarySyncQueryResults["librarySync.pairing"]> => {
      const link = await (await load()).pairing();
      return link ? { ok: true, link } : { ok: false, reason: "off" };
    },
  ),
  "librarySync.disconnect": query(z.object({}), async () => {
    await (await load()).disconnect();
    return ok;
  }),
  "pondSync.account": query(z.object({}), async () =>
    (await account()).state(),
  ),
  "pondSync.requestCode": query(
    z.object({ email: z.string().trim() }),
    async (params) => (await account()).requestCode(params.email),
  ),
  "pondSync.signIn": query(
    z.object({ email: z.string().trim(), code: z.string().trim() }),
    async (params) => (await account()).signIn(params.email, params.code),
  ),
  "pondSync.signOut": query(z.object({}), async () => {
    await (await account()).signOut();
    (await load()).syncNow();
    return ok;
  }),
  "pondSync.openBilling": query(
    z.object({ page: z.enum(["subscribe", "manage"]) }),
    async (params): Promise<PondSyncQueryResults["pondSync.openBilling"]> => {
      const result = await (await account()).billingUrl(params.page);
      if (!result.ok) return result;
      /** Only Stripe's https pages open; the URL comes from Pond Sync. */
      if (new URL(result.url).protocol !== "https:") {
        return { ok: false, reason: "server_error" };
      }
      await shell.openExternal(result.url);
      return ok;
    },
  ),
  "pondSync.libraries": query(
    z.object({}),
    async (): Promise<PondSyncQueryResults["pondSync.libraries"]> => {
      const result = await (await account()).libraries();
      if (!result.ok) return result;
      return { ...result, openLibrary: (await load()).openLibraryId() };
    },
  ),
} satisfies QueryHandlerMap;
