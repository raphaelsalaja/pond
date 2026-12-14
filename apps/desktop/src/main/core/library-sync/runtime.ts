/** The Library sync service the app runs, wired to the keychain, the app data folder and S3. */
import { hostname } from "node:os";
import { createS3Store } from "@pond/sync";
import { net } from "electron";
import { deleteSecret, getSecret, setSecret } from "../../keychain";
import { appDataRoot } from "../../paths";
import { machineId } from "./machine-id";
import { requestHandlers } from "./request-handlers";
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
  afterSync: (root) => processRequests(root, requestHandlers),
});
