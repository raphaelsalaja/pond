import { utilityProcess } from "electron";
import log from "electron-log/main.js";
import type { z } from "zod";
import { resolveMainOut } from "../../lib/resolve-preload";
import type { ModelProcessDependencies } from "./connection";
import type { ModelProcessResponse } from "./contract";

/** Connects a model process to Electron. The answers are checked before they reach the caller. */
export function electronModelProcess<Body, Result>(input: {
  label: string;
  entry: string;
  /** The name Activity Monitor shows. */
  serviceName: string;
  response: z.ZodType<ModelProcessResponse<Result>>;
}): ModelProcessDependencies<Body, Result> {
  return {
    label: input.label,
    spawn() {
      const child = utilityProcess.fork(resolveMainOut(input.entry), [], {
        serviceName: input.serviceName,
        stdio: ["ignore", "ignore", "pipe"],
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        log.warn(`[${input.label}] worker stderr`, String(chunk).trim());
      });
      return {
        onMessage: (listener) => {
          child.on("message", (message) => {
            listener(input.response.safeParse(message).data ?? null);
          });
        },
        onExit: (listener) => child.on("exit", listener),
        postMessage: (request) => child.postMessage(request),
        kill: () => {
          child.kill();
        },
      };
    },
    schedule(run, ms) {
      const timer = setTimeout(run, ms);
      timer.unref();
      return () => clearTimeout(timer);
    },
  };
}
