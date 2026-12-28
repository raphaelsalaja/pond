import { powerMonitor } from "electron";
import { IPC } from "../../../shared/constants";
import { mainEmbedsSaveText } from "../../../shared/text-embedding-host";
import { getDb } from "../../db";
import { broadcast } from "../../lib/broadcast";
import { labelWork } from "../../lib/main-thread-work";
import { getPrefs, subscribePrefs } from "../prefs";
import { encodeSaveDocuments } from "../query-embeddings";
import { createTextEmbeddingWorker } from "./text-embedding-worker";
import type { TextEmbeddingKick } from "./text-embedding-worker";

/** The one worker of the open Library, on the model the search process already runs. */
const worker = createTextEmbeddingWorker({
  runsHere: mainEmbedsSaveText(process.platform, process.arch),
  /** The same platforms the Library's watcher covers whole. */
  watches: process.platform === "darwin" || process.platform === "win32",
  getDb,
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

export function startTextEmbeddingWorker(): void {
  worker.start();
}

export function stopTextEmbeddingWorker(): void {
  worker.stop();
}

export function kickTextEmbeddingWorker(
  saveId: string,
  why?: TextEmbeddingKick,
): void {
  worker.kick(saveId, why);
}

export function restartTextEmbeddingPass(): void {
  worker.restart();
}
