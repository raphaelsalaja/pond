import { spawn } from "node:child_process";
import { posix } from "node:path";

interface OpenChild {
  unref: () => void;
  once: (event: "error", listener: (error: Error) => void) => void;
}

export type SpawnOpenProcess = (
  command: string,
  args: ReadonlyArray<string>,
  options: { detached: true; stdio: "ignore"; env: NodeJS.ProcessEnv },
) => OpenChild;

export interface OpenAppInstanceOptions {
  /** The executable inside a macOS app bundle, at `<bundle>/Contents/MacOS/<name>`. */
  execPath: string;
  env?: NodeJS.ProcessEnv;
  spawnProcess?: SpawnOpenProcess;
  onError: (error: Error) => void;
}

/** A GUI launch from a plain Node host must not carry Node-mode into the app bundle. */
export function guiProcessEnv(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const childEnv = { ...env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  return childEnv;
}

/** Starts a new instance of the macOS app bundle that contains `execPath`. */
export function openAppInstance({
  execPath,
  env = process.env,
  spawnProcess = spawn,
  onError,
}: OpenAppInstanceOptions): void {
  const bundle = posix.resolve(execPath, "../../..");
  const child = spawnProcess("open", ["-n", bundle], {
    detached: true,
    stdio: "ignore",
    env: guiProcessEnv(env),
  });
  child.once("error", onError);
  child.unref();
}
