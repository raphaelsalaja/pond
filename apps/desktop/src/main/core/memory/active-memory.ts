import { saves } from "@pond/schema/db";
import type Database from "better-sqlite3";
import { and, inArray, isNull } from "drizzle-orm";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { resolvePaths } from "../../paths";
import { MCP_ACCESS_OFF, mcpToolAllowed } from "../agent/mcp-access";
import { encodeQueryEmbeddings } from "../query-embeddings";
import type { MemoryKind } from "./format";
import { embedLibraryMemory } from "./library-memory";
import { reconcileMemory } from "./memory-index";
import { createMemoryWriter } from "./memory-writer";
import type {
  MemoryWriter,
  RememberInput,
  RememberResult,
} from "./memory-writer";
import { recallMemory } from "./recall";
import type { Recall, RecallInput, RecalledSave } from "./recall";

/** Kinds only the person, or Pond on their behalf, may write. Agents read them as the person's own words. */
export const AGENT_REFUSED_KINDS: ReadonlyArray<MemoryKind> = [
  "context",
  "directive",
];

/** Beside the index, not in the Library, so a synced Library never carries a lock to another Mac. */
export function memoryLockPath(indexDb: string): string {
  return `${indexDb}.memory-lock`;
}

let bound: {
  sqlite: Database.Database;
  root: string;
  writer: MemoryWriter;
} | null = null;

/**
 * The writer for the Library open in this process. Pond, every `Pond --mcp`
 * server and the fish share it through the same files, index and lock, so a
 * switch to another Library binds a new writer and a caller still holding the
 * old Library's id is refused.
 */
export async function activeMemoryWriter(): Promise<MemoryWriter> {
  const db = await getDb();
  const paths = resolvePaths();
  if (bound?.sqlite === db.$raw && bound.root === paths.libraryRoot) {
    return bound.writer;
  }
  const writer = createMemoryWriter({
    root: paths.libraryRoot,
    libraryId: paths.libraryId,
    sqlite: db.$raw,
    lockPath: memoryLockPath(paths.indexDb),
  });
  bound = { sqlite: db.$raw, root: paths.libraryRoot, writer };
  return writer;
}

async function citeSaves(
  ids: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, RecalledSave>> {
  if (ids.length === 0) return new Map();
  const db = await getDb();
  const rows = await db
    .select({ id: saves.id, title: saves.title, url: saves.url })
    .from(saves)
    .where(and(inArray(saves.id, [...ids]), isNull(saves.deletedAt)));
  return new Map(rows.map((row) => [row.id, row]));
}

async function queryVector(query: string): Promise<ArrayLike<number> | null> {
  try {
    return (await encodeQueryEmbeddings(query, [])).text?.vector ?? null;
  } catch (cause) {
    log.warn("[pond memory] recall fell back to keywords", cause);
    return null;
  }
}

/**
 * Recalls from the open Library's memory. Reads `memory/` first, so a file
 * written by another process or edited in another app is found even while
 * Pond is closed and nothing watches the folder.
 */
export async function recallActiveMemory(input: RecallInput): Promise<Recall> {
  const db = await getDb();
  await reconcileMemory(db.$raw, resolvePaths().libraryRoot);
  const vector = await queryVector(input.query);
  return recallMemory(db.$raw, input, { citeSaves, vector });
}

/**
 * Writes memory for an agent outside Pond, after checking the person turned
 * Write Memory on. The setting is read here, in the process that writes, so
 * nothing reaching Pond's socket can skip it. `embed` is for the app, which
 * keeps the text model loaded; a `Pond --mcp` server leaves vectors for the
 * app to fill on its next launch.
 */
export async function rememberForAgent(
  input: RememberInput,
  { embed }: { embed: boolean },
): Promise<RememberResult> {
  if (!(await mcpToolAllowed("remember"))) {
    return { ok: false, error: MCP_ACCESS_OFF.remember };
  }
  const writer = await activeMemoryWriter();
  const result = await writer.remember(input, {
    refuseKinds: AGENT_REFUSED_KINDS,
  });
  if (result.ok && embed) embedLibraryMemory(await getDb());
  return result;
}
