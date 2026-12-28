import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { promisify } from "node:util";
import { SAFARI_APP_GROUP, SHARE_INBOX_DIR } from "@pond/schema/native";

const WINDOWS_SID = /^S-\d+(?:-\d+)+$/;
export const WINDOWS_SID_LOOKUP_TIMEOUT_MS = 3000;
const execFileAsync = promisify(execFile);

/** Where a native host keeps saves sent while Pond is closed; `pond-native-host.c` repeats it. */
const QUEUED_SAVES_DIR = "queued-saves";

export type WindowsSidLoader = () => Promise<string>;

export function parseWindowsUserSid(output: string): string {
  const match = /,"(S-\d+(?:-\d+)+)"\s*$/.exec(output.trim());
  const sid = match?.[1];
  if (!sid || !WINDOWS_SID.test(sid)) {
    throw new Error("Could not resolve the current Windows user SID.");
  }
  return sid;
}

async function loadWindowsUserSid(): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      /** An absolute path, since Git Bash's whoami can shadow the system one on PATH. */
      join(
        process.env.SystemRoot ?? String.raw`C:\Windows`,
        "System32",
        "whoami.exe",
      ),
      ["/user", "/fo", "csv", "/nh"],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: WINDOWS_SID_LOOKUP_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: 64 * 1024,
      },
    );
    return parseWindowsUserSid(stdout);
  } catch (cause) {
    throw new Error("Could not resolve the current Windows user SID.", {
      cause,
    });
  }
}

export function createWindowsUserSidResolver(
  load: WindowsSidLoader = loadWindowsUserSid,
): WindowsSidLoader {
  let cached: string | null = null;
  let pending: Promise<string> | null = null;
  return () => {
    if (cached) return Promise.resolve(cached);
    if (pending) return pending;
    const lookup = load()
      .then((sid) => {
        if (!WINDOWS_SID.test(sid)) {
          throw new Error("Could not resolve the current Windows user SID.");
        }
        cached = sid;
        return sid;
      })
      .finally(() => {
        if (pending === lookup) pending = null;
      });
    pending = lookup;
    return lookup;
  };
}

const resolveWindowsUserSid = createWindowsUserSidResolver();

export function windowsNativePipePath(sid: string): string {
  if (!WINDOWS_SID.test(sid)) throw new Error("Invalid Windows user SID.");
  return `\\\\.\\pipe\\pond-native-host-${sid}`;
}

/** Safari extension connect path; keep in lockstep with `SafariWebExtensionHandler.swift`. */
export function safariSocketPath(home: string = homedir()): string {
  return posix.join(
    home,
    "Library/Group Containers",
    SAFARI_APP_GROUP,
    "native.sock",
  );
}

/** Where the Safari handler keeps saves sent while Pond is closed; keep in lockstep with `SafariWebExtensionHandler.swift`. */
export function safariQueuedSavesPath(home: string = homedir()): string {
  return posix.join(
    home,
    "Library/Group Containers",
    SAFARI_APP_GROUP,
    QUEUED_SAVES_DIR,
  );
}

/** Share extension drop folder; keep in lockstep with `PondSocket.swift`. */
export function shareInboxPath(home: string = homedir()): string {
  return posix.join(
    home,
    "Library/Group Containers",
    SAFARI_APP_GROUP,
    SHARE_INBOX_DIR,
  );
}

/**
 * Linux has no fixed per-user socket directory. Prefer the session runtime
 * directory, then an existing `/run/user/<uid>` socket (for stripped MCP stdio
 * environments), then the XDG config root; `pond-native-host.c` repeats the env order.
 */
function linuxNativeSocketPath(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  uid: number | null = process.getuid?.() ?? null,
  pathExists: (path: string) => boolean = existsSync,
): string {
  if (env.XDG_RUNTIME_DIR && posix.isAbsolute(env.XDG_RUNTIME_DIR)) {
    return posix.join(env.XDG_RUNTIME_DIR, "pond", "native.sock");
  }
  if (uid !== null) {
    const runtimeSocket = posix.join(
      "/run/user",
      String(uid),
      "pond",
      "native.sock",
    );
    if (pathExists(runtimeSocket)) {
      return runtimeSocket;
    }
  }
  if (env.XDG_CONFIG_HOME && posix.isAbsolute(env.XDG_CONFIG_HOME)) {
    return posix.join(env.XDG_CONFIG_HOME, "pond", "native.sock");
  }
  return posix.join(home, ".config", "pond", "native.sock");
}

/** Chrome native-host connect path; keep in lockstep with `pond-native-host.c`. */
export async function nativeSocketPath(
  platform: NodeJS.Platform = process.platform,
  sidResolver: WindowsSidLoader = resolveWindowsUserSid,
  sandbox: string | undefined = process.env.POND_SANDBOX,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  uid: number | null = process.getuid?.() ?? null,
  pathExists: (path: string) => boolean = existsSync,
): Promise<string> {
  if (platform === "win32") {
    const pipe = windowsNativePipePath(await sidResolver());
    /** Pipe names are machine-global, so a sandbox gets its own and never takes the installed app's pipe. */
    if (!sandbox) return pipe;
    const id = createHash("sha256").update(sandbox).digest("hex").slice(0, 16);
    return `${pipe}-sandbox-${id}`;
  }
  if (sandbox) {
    return posix.join(sandbox, "native.sock");
  }
  if (platform === "linux") {
    return linuxNativeSocketPath(env, home, uid, pathExists);
  }
  return posix.join(home, "Library/Application Support/Pond", "native.sock");
}

/**
 * The folder the native host fills while Pond is closed. Linux keeps it in the config
 * root, since the runtime directory that holds the socket is emptied at sign-out.
 */
export function queuedSavesPath(
  platform: NodeJS.Platform = process.platform,
  sandbox: string | undefined = process.env.POND_SANDBOX,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  if (sandbox) return join(sandbox, QUEUED_SAVES_DIR);
  if (platform === "win32") {
    return win32.join(
      env.APPDATA ?? win32.join(home, "AppData", "Roaming"),
      "Pond",
      QUEUED_SAVES_DIR,
    );
  }
  if (platform === "linux") {
    const config =
      env.XDG_CONFIG_HOME && posix.isAbsolute(env.XDG_CONFIG_HOME)
        ? env.XDG_CONFIG_HOME
        : posix.join(home, ".config");
    return posix.join(config, "pond", QUEUED_SAVES_DIR);
  }
  return posix.join(home, "Library/Application Support/Pond", QUEUED_SAVES_DIR);
}
