import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { BrowserWindow, dialog, shell } from "electron";
import { z } from "zod";
import type { LibrarySyncQueryResults } from "../../../shared/library-sync-contracts";
import type { PondSyncQueryResults } from "../../../shared/pond-sync-contracts";
import { libraryRoot } from "../../paths";
import { ensurePondSuffix } from "./library-location-paths";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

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
    title: "Download Synced Library",
    nameFieldLabel: "Library Name:",
    buttonLabel: "Download",
    defaultPath: join(current ? dirname(current) : homedir(), "Synced.pond"),
    properties: ["createDirectory" as const],
  };
  const picked = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options);
  return picked.canceled || !picked.filePath
    ? null
    : ensurePondSuffix(picked.filePath);
}

export const librarySyncQueries = {
  "librarySync.status": query(z.object({}), async () =>
    (await load()).status(),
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
