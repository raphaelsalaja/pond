import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { app } from "electron";

const HELPER = "pond-default-app";

function helperCandidates(): Array<string> {
  return [
    join(process.resourcesPath ?? "", "bin", HELPER),
    resolve(app.getAppPath(), "resources", "bin", HELPER),
  ];
}

export async function setPondAsDefaultMarkdownApp(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  if (process.platform !== "darwin") {
    return { ok: false, error: "Default apps can only change on macOS." };
  }
  const helper = helperCandidates().find((candidate) => existsSync(candidate));
  if (!helper) {
    return { ok: false, error: "The default app helper is missing." };
  }
  return new Promise((resolvePromise) => {
    const child = spawn(helper, [], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    const timeout = setTimeout(() => child.kill(), 10_000);
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timeout);
      resolvePromise({ ok: false, error: "The default app helper failed." });
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolvePromise({ ok: true });
      } else {
        resolvePromise({
          ok: false,
          error: stderr.trim() || "The default app helper failed.",
        });
      }
    });
  });
}
