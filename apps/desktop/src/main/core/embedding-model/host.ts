import type { utilityProcess } from "electron";
import log from "electron-log/main.js";
import { electronApi } from "../../electron-api";
import { resolveMainOut } from "../../lib/resolve-preload";
import { runsQueueWorkerInProcess } from "../pipeline/worker-mode";
import { EmbeddingMessageSchema } from "./contract";
import { encoderDeviceLog, openModelProcess } from "./host-core";
import type { EmbeddingProcess } from "./host-core";
import { openEmbeddingTextModel } from "./model";
import type { EmbeddingModel } from "./model";

const encoderOpened = encoderDeviceLog(log);

function spawn(processes: typeof utilityProcess): EmbeddingProcess {
  const child = processes.fork(resolveMainOut("embedding-worker.js"), [], {
    serviceName: "Pond Search Model",
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    log.warn("[embedding-gemma] worker stderr", String(chunk).trim());
  });
  return {
    onMessage: (listener) => {
      child.on("message", (message) => {
        const response = EmbeddingMessageSchema.safeParse(message);
        if (response.success) listener(response.data);
      });
    },
    onExit: (listener) => {
      child.on("exit", listener);
    },
    postMessage: (request) => child.postMessage(request),
    kill: () => {
      child.kill();
    },
  };
}

/** In main where there is no utility process, and on Linux, where `sharp`, which the model's library loads, isn't safe in one. */
export function openTextModel(root: string): Promise<EmbeddingModel> {
  const { app, utilityProcess } = electronApi;
  return app?.isReady() && utilityProcess && !runsQueueWorkerInProcess()
    ? openModelProcess(() => spawn(utilityProcess), root, encoderOpened)
    : openEmbeddingTextModel(root, encoderOpened);
}
