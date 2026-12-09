import { existsSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { load as loadSqliteVec } from "sqlite-vec";
import { ExploreWorkerRequestSchema } from "./contract";
import type { ExploreWorkerResponse } from "./contract";
import { placeExploreLayout } from "./layout-store";

/**
 * Runs in a utility process, so laying out 100,000 Saves never blocks main. It opens the Library index itself, reads
 * the vectors, writes the positions and exits; main reads the stored map when it answers.
 */

/** Only the slow path through `vec0` needs the extension; the shadow-table read works without it. */
function loadVec(sqlite: Database.Database): void {
  const os = process.platform === "win32" ? "windows" : process.platform;
  const ext =
    process.platform === "darwin"
      ? "dylib"
      : process.platform === "win32"
        ? "dll"
        : "so";
  const unpacked = process.resourcesPath
    ? join(
        process.resourcesPath,
        "app.asar.unpacked",
        "node_modules",
        `sqlite-vec-${os}-${process.arch}`,
        `vec0.${ext}`,
      )
    : null;
  try {
    if (unpacked && existsSync(unpacked)) sqlite.loadExtension(unpacked);
    else loadSqliteVec(sqlite);
  } catch {
    /** Without it the shadow tables still answer. */
  }
}

process.parentPort.once("message", (event) => {
  const request = ExploreWorkerRequestSchema.safeParse(event.data);
  let response: ExploreWorkerResponse;
  if (request.success) {
    let sqlite: Database.Database | null = null;
    try {
      sqlite = new Database(request.data.dbPath);
      sqlite.pragma("busy_timeout = 10000");
      loadVec(sqlite);
      response = { ok: true, result: placeExploreLayout(sqlite, request.data) };
    } catch (error) {
      response = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      sqlite?.close();
    }
  } else {
    response = {
      ok: false,
      error: "Explore layout worker got a malformed request",
    };
  }
  process.parentPort.postMessage(response);
});
