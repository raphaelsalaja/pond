import { powerMonitor } from "electron";
import log from "electron-log/main.js";
import { IPC } from "../../../shared/constants";
import { mainEmbedsSaveText } from "../../../shared/text-embedding-host";
import { broadcast } from "../../lib/broadcast";
import { labelWork } from "../../lib/main-thread-work";
import { currentLibrary } from "../open-library";
import { getPrefs, subscribePrefs } from "../prefs";
import { encodeSaveDocuments } from "../query-embeddings";
import { createTextEmbeddingWorker } from "./text-embedding-worker";
import type {
  TextEmbeddingKick,
  TextEmbeddingWorker,
} from "./text-embedding-worker";

/** The open Library's worker. Each Library that is open gets its own. */
let worker: TextEmbeddingWorker | null = null;

/**
 * A worker for the Library that is open now, on the model the search process already runs.
 * The Library is read once, when the worker is made, and the worker stays with it: a batch that outlives a Library switch never reads the next Library.
 */
function openLibraryWorker(): TextEmbeddingWorker {
  const library = currentLibrary();
  library.catch((cause: unknown) => {
    log.warn("[pond text embedding] the Library did not open", cause);
  });
  return createTextEmbeddingWorker({
    runsHere: mainEmbedsSaveText(process.platform, process.arch),
    /** The same platforms the Library's watcher covers whole. */
    watches: process.platform === "darwin" || process.platform === "win32",
    getDb: async () => (await library).db,
    getPrefs,
    subscribePrefs,
    async embed(title, text) {
      const [vector] = await encodeSaveDocuments([{ title, text }]);
      if (!vector) throw new Error("The model returned no vector.");
      return vector;
    },
    announce: (action) => broadcast(IPC.syncAction, action),
    pace: () => ({
      hidden: false,
      focused: true,
      onBattery: powerMonitor.isOnBatteryPower(),
      thermal:
        process.platform === "darwin"
          ? powerMonitor.getCurrentThermalState()
          : "unknown",
      reliefAt: null,
    }),
    run: (tick) => void labelWork("text embedding", tick),
  });
}

export function startTextEmbeddingWorker(): void {
  if (worker) return;
  worker = openLibraryWorker();
  worker.start();
}

export function stopTextEmbeddingWorker(): void {
  worker?.stop();
  worker = null;
}

export function kickTextEmbeddingWorker(
  saveId: string,
  why?: TextEmbeddingKick,
): void {
  worker?.kick(saveId, why);
}

export function restartTextEmbeddingPass(): void {
  worker?.restart();
}
