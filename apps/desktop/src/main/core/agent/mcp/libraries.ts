import { statSync } from "node:fs";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { openSqlite, wrapSqlite } from "../../../database/client";
import { guestLibrary } from "../../../database/guest";
import { initializePondSchema } from "../../../database/pond-schema";
import { readLibraryId } from "../../../lib/library-id";
import { libraryPaths, resolvePaths } from "../../../paths";
import { listRecentLibraries } from "../../recent-libraries";

const knownIds = new Map<string, string>();

async function switcher() {
  const { appData, libraryRoot, indexesDir } = resolvePaths();
  const entries = await listRecentLibraries(
    join(appData, "recent-libraries.json"),
    libraryRoot,
  );
  return entries.map(({ path, name, active, lastOpened, available }) => {
    let current: string | null = null;
    try {
      current = readLibraryId(path);
    } catch {
      available = false;
    }
    if (
      current === "." ||
      current === ".." ||
      (current && /[/\\\0]/.test(current))
    )
      current = null;
    if (current) knownIds.set(path, current);
    const id = current ?? knownIds.get(path) ?? null;
    const indexed =
      !!id &&
      !!statSync(join(indexesDir, id + ".db"), {
        throwIfNoEntry: false,
      })?.isFile();
    return {
      path,
      info: {
        id,
        name,
        open: active,
        available: available && !!current,
        indexed,
        lastOpened,
      },
    };
  });
}

export async function listLibraries() {
  return { libraries: (await switcher()).map(({ info }) => info) };
}

function failure(reason: string, error: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ reason, error }) }],
  };
}

export async function readLibrary(
  id: string,
  run: () => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
  const entry = (await switcher()).find(({ info }) => info.id === id);
  if (!entry)
    return failure(
      "library_unknown",
      "Call list_libraries and choose a Library id from the list.",
    );
  const { path, info } = entry;
  if (!info.available)
    return failure(
      "library_unavailable",
      "Ask the person to make this Library available on this Mac.",
    );
  if (!info.indexed)
    return failure(
      "library_unindexed",
      "Ask the person to open this Library in Pond once on this Mac.",
    );
  const paths = libraryPaths(resolvePaths().appData, path, id);
  const sqlite = openSqlite(paths.indexDb);
  try {
    initializePondSchema(sqlite);
    return await guestLibrary.run(
      { paths, db: wrapSqlite(sqlite), library: { id, name: info.name } },
      run,
    );
  } finally {
    sqlite.close();
  }
}
