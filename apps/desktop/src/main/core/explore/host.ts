import { app, utilityProcess } from "electron";
import log from "electron-log/main.js";
import { resolveMainOut } from "../../lib/resolve-preload";
import { ExploreWorkerResponseSchema } from "./contract";
import type { ExploreWorkerRequest } from "./contract";
import type { PlaceResult } from "./layout-store";

/** A first layout of 100,000 Saves takes seconds; one still running after this is stuck. */
const TIMEOUT_MS = 10 * 60_000;

let queue: Promise<unknown> = Promise.resolve();

function run(request: ExploreWorkerRequest): Promise<PlaceResult> {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(
      resolveMainOut("explore-layout-worker.js"),
      [],
      {
        serviceName: "Pond Explore Layout",
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let settled = false;
    const finish = (error: Error | null, result?: PlaceResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else if (result) resolve(result);
    };
    const timer = setTimeout(
      () => finish(new Error("Explore layout timed out")),
      TIMEOUT_MS,
    );
    child.stderr?.on("data", (chunk: Buffer) => {
      log.warn("[pond explore] worker stderr", String(chunk).trim());
    });
    child.on("message", (message) => {
      const response = ExploreWorkerResponseSchema.safeParse(message);
      if (!response.success) {
        finish(new Error("Explore layout worker sent a malformed answer"));
      } else if (response.data.ok) {
        finish(null, response.data.result);
      } else {
        finish(new Error(response.data.error));
      }
    });
    child.on("exit", (code) => {
      finish(new Error(`Explore layout worker exited with ${code}`));
    });
    child.postMessage(request);
  });
}

/**
 * Lays a scope out in a utility process, one scope at a time: two runs over the same scope would race for its cells.
 * The worker opens the index itself, so main only waits.
 */
export function placeInWorker(
  request: ExploreWorkerRequest,
): Promise<PlaceResult> {
  if (!app.isReady()) {
    return Promise.reject(
      new Error("Explore layout needs Electron to be ready"),
    );
  }
  const next = queue.then(() => run(request));
  queue = next.catch(() => undefined);
  return next;
}
