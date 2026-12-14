/** The Library sync service the app runs, wired to the keychain, the app data folder, S3 and Pond Sync. */
import { hostname } from "node:os";
import { createS3Store, POND_SYNC_URL } from "@pond/sync";
import { net } from "electron";
import { deleteSecret, getSecret, setSecret } from "../../keychain";
import { appDataRoot } from "../../paths";
import { machineId } from "./machine-id";
import { createPondAccount } from "./pond-account";
import { requestHandlers } from "./request-handlers";
import { processRequests } from "./requests";
import { createLibrarySyncService } from "./service";

const secrets = { getSecret, setSecret, deleteSecret };
const deviceName = hostname().replace(/\.local$/i, "") || "Computer";

/** `POND_SYNC_URL` points a development build at a Pond Sync server of its own. */
export const pondAccount = createPondAccount({
  secrets,
  server: process.env["POND_SYNC_URL"] || POND_SYNC_URL,
  deviceName,
});

export const librarySync = createLibrarySyncService({
  remoteFor: (target) =>
    target.kind === "pond"
      ? pondAccount.storeFor(target.library)
      : createS3Store({
          ...target,
          endpoint: target.endpoint.trim() || undefined,
        }),
  secrets,
  appData: appDataRoot(),
  isOnline: () => net.isOnline(),
  deviceName,
  machineId,
  afterSync: (root) => processRequests(root, requestHandlers),
});
