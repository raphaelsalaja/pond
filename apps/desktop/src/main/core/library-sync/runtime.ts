/** The Library sync service the app runs, wired to the keychain, the app data folder and S3. */
import { hostname } from "node:os";
import { createS3Store } from "@pond/sync";
import { net } from "electron";
import { deleteSecret, getSecret, setSecret } from "../../keychain";
import { appDataRoot } from "../../paths";
import { machineId } from "./machine-id";
import { processRequests } from "./requests";
import { createLibrarySyncService } from "./service";

export const librarySync = createLibrarySyncService({
  remoteFor: (bucket) =>
    createS3Store({ ...bucket, endpoint: bucket.endpoint.trim() || undefined }),
  secrets: { getSecret, setSecret, deleteSecret },
  appData: appDataRoot(),
  isOnline: () => net.isOnline(),
  deviceName: hostname().replace(/\.local$/i, "") || "Computer",
  machineId,
  /** The capture pipeline and file import load only when a phone has asked for a Save. */
  afterSync: (root) =>
    processRequests(root, {
      async saveLink(url) {
        const { enqueue } = await import("../pipeline/enqueue");
        await enqueue(url, { trigger: "library-sync:request" });
      },
      async saveFiles(filePaths, savedAt, id) {
        const { createManualSave } = await import("../manual-import");
        const result = await createManualSave({
          filePaths,
          savedAt,
          sourceId: `iphone:${id}`,
          importedFrom: "iphone",
          inboxChannel: "captures",
        });
        if (!result.ok) throw new Error(result.error);
      },
    }),
});
