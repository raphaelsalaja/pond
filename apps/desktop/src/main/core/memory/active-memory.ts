import { agentChatFish, agentChats, saves } from "@pond/schema/db";
import type Database from "better-sqlite3";
import { and, eq, inArray, isNull } from "drizzle-orm";
import log from "electron-log/main.js";
import { DEFAULT_FISH_ID } from "../../../shared/fish-contracts";
import type {
  MemoryCorrectionResult,
  MemoryView,
} from "../../../shared/memory-view";
import { getDb } from "../../db";
import { resolvePaths } from "../../paths";
import { MCP_ACCESS_OFF, mcpToolAllowed } from "../agent/mcp-access";
import { encodeQueryEmbeddings } from "../query-embeddings";
import { chatMemory, chatMemoryContext } from "./chat-memory";
import { correctMemory } from "./corrections";
import type { MemoryCorrection } from "./corrections";
import { memoryEntity, memoryEvidence, memoryMarks } from "./format";
import type { MemoryKind } from "./format";
import { embedLibraryMemory } from "./library-memory";
import {
  listMemoryIssues,
  listMemoryUnits,
  reconcileMemory,
} from "./memory-index";
import { createMemoryWriter } from "./memory-writer";
import type {
  ForgetInput,
  ForgetResult,
  MemoryWriter,
  RememberInput,
  RememberResult,
} from "./memory-writer";
import { recallMemory } from "./recall";
import type { Recall, RecallInput, RecalledSave } from "./recall";
import { reflectMemory } from "./reflect";
import type { Reflection, ReflectInput } from "./reflect";

/** Kinds only the person, or Pond on their behalf, may write. Agents read them as the person's own words. */
export const AGENT_REFUSED_KINDS: ReadonlyArray<MemoryKind> = [
  "context",
  "directive",
];

/** Beside the index, not in the Library, so a synced Library never carries a lock to another Mac. */
function memoryLockPath(indexDb: string): string {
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
async function activeMemoryWriter(): Promise<MemoryWriter> {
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
 * Which of these live Saves a reader may see. A fish limited to some folders
 * or tags passes this, so a memory never names a Save outside its scope.
 */
export type AdmitSaves = (
  ids: ReadonlyArray<string>,
) => Promise<ReadonlySet<string>>;

function citer(admit: AdmitSaves | undefined) {
  if (!admit) return citeSaves;
  return async (ids: ReadonlyArray<string>) => {
    const cited = await citeSaves(ids);
    const admitted = cited.size ? await admit([...cited.keys()]) : new Set();
    return new Map([...cited].filter(([id]) => admitted.has(id)));
  };
}

/**
 * Recalls from the open Library's memory. Reads `memory/` first, so a file
 * written by another process or edited in another app is found even while
 * Pond is closed and nothing watches the folder.
 */
export async function recallActiveMemory(
  input: RecallInput,
  admit?: AdmitSaves,
): Promise<Recall> {
  const db = await getDb();
  await reconcileMemory(db.$raw, resolvePaths().libraryRoot);
  const vector = await queryVector(input.query);
  return recallMemory(db.$raw, input, { citeSaves: citer(admit), vector });
}

/**
 * What an answer to a question needs from the open Library's memory: recall,
 * the text of the Saves it cites, related Saves and contradictions. `admit`
 * limits every Save named to the ones a fish may see.
 */
export async function reflectActiveMemory(
  input: ReflectInput,
  admit?: AdmitSaves,
): Promise<Reflection> {
  const db = await getDb();
  await reconcileMemory(db.$raw, resolvePaths().libraryRoot);
  const vector = await queryVector(input.question);
  return reflectMemory(db.$raw, input, { citeSaves: citer(admit), vector });
}

/**
 * The open Library's memory for a fish chat, as model context: the person's
 * context and rules, and a small recall on the chat's opening message.
 */
export async function chatMemoryForActiveLibrary(
  opening: string,
  admit?: AdmitSaves,
): Promise<string> {
  const db = await getDb();
  await reconcileMemory(db.$raw, resolvePaths().libraryRoot);
  const query = opening.trim().slice(0, 2000);
  const vector = query ? await queryVector(query) : null;
  return chatMemoryContext(
    await chatMemory(db.$raw, query, { citeSaves: citer(admit), vector }),
  );
}

/**
 * Writes memory a fish proposed, once the person approved it in the chat.
 * That approval is the gate, so the Write Memory setting, which is for agents
 * outside Pond, doesn't apply, and a fish may draft context and rules too.
 */
export async function rememberForFish(
  input: RememberInput,
): Promise<RememberResult> {
  const writer = await activeMemoryWriter();
  const result = await writer.remember(input);
  if (result.ok) embedLibraryMemory(await getDb());
  return result;
}

/**
 * Writes a fact extraction found, for a fish the person let learn. Like an
 * agent outside Pond, it can't write the person's context or rules.
 */
export async function rememberForExtractor(
  input: RememberInput,
): Promise<RememberResult> {
  return (await activeMemoryWriter()).remember(input, {
    refuseKinds: AGENT_REFUSED_KINDS,
  });
}

/** Takes back memory a fish wrote, when the person undoes it in the chat. */
export async function forgetForFish(input: ForgetInput): Promise<ForgetResult> {
  return (await activeMemoryWriter()).forget(input);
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

/**
 * Every memory unit in the open Library, retired ones too, with the live
 * Saves and the fish chats they cite, for the memory view.
 */
export async function activeMemoryView(): Promise<MemoryView> {
  const db = await getDb();
  await reconcileMemory(db.$raw, resolvePaths().libraryRoot);
  const units = listMemoryUnits(db.$raw, { includeRetired: true }).map(
    (unit) => {
      const evidence = memoryEvidence(unit);
      const marks = memoryMarks(unit);
      const entity = memoryEntity(unit);
      return {
        id: unit.id,
        path: unit.path,
        kind: unit.kind,
        scope: unit.scope,
        title: unit.title,
        body: unit.body,
        actor: unit.actor,
        recordedAt: unit.recordedAt,
        occurredAt: unit.occurredAt,
        saves: unit.saves,
        chats: evidence.chats,
        contradicts: evidence.contradicts,
        entities: evidence.entities,
        entityType: unit.kind === "entity" ? entity.type : null,
        aliases: unit.kind === "entity" ? entity.aliases : [],
        supersedes: unit.supersedes,
        ...marks,
      };
    },
  );
  const saveIds = [...new Set(units.flatMap((unit) => unit.saves))];
  const chatIds = [...new Set(units.flatMap((unit) => unit.chats))];
  const cited = await citeSaves(saveIds);
  const chats = chatIds.length
    ? await db
        .select({
          id: agentChats.id,
          title: agentChats.title,
          fishId: agentChatFish.fishId,
        })
        .from(agentChats)
        .leftJoin(agentChatFish, eq(agentChatFish.chatId, agentChats.id))
        .where(inArray(agentChats.id, chatIds))
    : [];
  return {
    units,
    saves: saveIds.flatMap((id) => {
      const save = cited.get(id);
      return save ? [save] : [];
    }),
    chats: chats.map((chat) => ({
      ...chat,
      fishId: chat.fishId ?? DEFAULT_FISH_ID,
    })),
    issues: listMemoryIssues(db.$raw).length,
  };
}

/**
 * A correction the person made in the memory view, written to the unit's
 * file. Like a fish's approved memory, it's the person's own act, so the
 * Write Memory setting for outside agents doesn't apply.
 */
export async function correctActiveMemory(
  correction: MemoryCorrection,
): Promise<MemoryCorrectionResult> {
  const writer = await activeMemoryWriter();
  const db = await getDb();
  const result = await correctMemory(
    writer,
    { sqlite: db.$raw, root: resolvePaths().libraryRoot },
    correction,
  );
  if (!result.ok) return result;
  embedLibraryMemory(db);
  return { ok: true };
}
