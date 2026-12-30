import { app } from "electron";
import log from "electron-log/main.js";
import { pondOperationCatalog } from "./core/agent/operations";
import { getPrefs } from "./core/prefs";
import { tagSaveIds } from "./core/tags";
import {
  localEditCatalog,
  serverNativeDispatch,
  serverOperationPorts,
} from "./server-local-edits";

/**
 * Opens the per-user socket in server mode and says so on the server's output. The socket is
 * the app's own: same path, owner-only, one request per connection. A server and the app
 * can't share a data folder, so only one of them ever listens there.
 */
export async function listenForLocalEdits(): Promise<void> {
  const [
    { startNativeServer, stopNativeServer },
    { liveNativePorts },
    { nativeSocketPath },
    { nativeOperations },
    { agentOperationsForQueries },
    { bulkQueries },
    { foldersQueries },
  ] = await Promise.all([
    import("./native/server"),
    import("./native/ports"),
    import("./native/paths"),
    import("./native/operations"),
    import("./ipc/queries/agent-operations"),
    import("./ipc/queries/bulk"),
    import("./ipc/queries/folders"),
  ]);
  const saveEdits = agentOperationsForQueries({
    ...bulkQueries,
    ...foldersQueries,
  });
  const live = liveNativePorts();
  const path = await nativeSocketPath();
  const server = await startNativeServer({
    path,
    dispatch: serverNativeDispatch({
      appVersion: live.appVersion,
      libraryInfo: live.libraryInfo,
      capture: live.capture,
      captureStatus: live.captureStatus,
      enqueue: live.enqueue,
      saveLookup: live.saveLookup,
      foldersList: live.foldersList,
      tagsList: live.tagsList,
      extensionSettings: live.extensionSettings,
      operations: serverOperationPorts(
        nativeOperations(getPrefs, tagSaveIds, () => {
          const registered = pondOperationCatalog();
          return localEditCatalog(
            registered.operations,
            saveEdits,
            registered.libraryId,
          );
        }),
      ),
    }),
  });
  app.once("will-quit", () => {
    void stopNativeServer(server).catch((cause: unknown) =>
      log.warn("[pond server] closing the local socket failed", cause),
    );
  });
  process.stdout.write(`Local edits: listening on ${path}\n`);
}
