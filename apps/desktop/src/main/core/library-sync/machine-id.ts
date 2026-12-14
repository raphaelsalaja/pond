/**
 * A stable id for this computer, so sync state that Migration Assistant or a backup restore
 * copies to another computer is noticed, and that computer starts as a new device. Only a hash
 * is kept, never the hardware id itself.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import log from "electron-log/main.js";

/** Reads the hardware id out of `ioreg` on macOS or `reg query` on Windows. */
export function parseMachineId(
  platform: NodeJS.Platform,
  output: string,
): string | null {
  const pattern =
    platform === "darwin"
      ? /"IOPlatformUUID" = "([^"]+)"/
      : /MachineGuid\s+REG_SZ\s+(\S+)/;
  return pattern.exec(output)?.[1] ?? null;
}

function command(): [string, Array<string>] | null {
  if (process.platform === "darwin") {
    return ["ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"]];
  }
  if (process.platform === "win32") {
    return [
      "reg",
      [
        "query",
        String.raw`HKLM\SOFTWARE\Microsoft\Cryptography`,
        "/v",
        "MachineGuid",
      ],
    ];
  }
  return null;
}

function rawMachineId(): string | null {
  const run = command();
  if (run) {
    const [file, args] = run;
    const output = execFileSync(file, args, {
      encoding: "utf8",
      timeout: 2000,
    });
    return parseMachineId(process.platform, output);
  }
  for (const file of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
    const id = readFileSync(file, "utf8").trim();
    if (id) return id;
  }
  return null;
}

let cached: string | undefined | null = null;

/** Undefined when the id can't be read; sync then works as before, without the check. */
export function machineId(): string | undefined {
  if (cached !== null) return cached;
  try {
    const raw = rawMachineId();
    cached = raw
      ? createHash("sha256").update(`pond-sync ${raw}`).digest("hex")
      : undefined;
  } catch (cause) {
    log.warn("[pond sync] couldn't read this computer's id", cause);
    cached = undefined;
  }
  return cached;
}
