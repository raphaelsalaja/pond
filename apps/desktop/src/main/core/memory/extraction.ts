import { POSSIBLE_SENSITIVE_THRESHOLD } from "@pond/schema/content-safety";
import { saves } from "@pond/schema/db";
import type Database from "better-sqlite3";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import type { Fish } from "../../../shared/fish-contracts";
import type { Db } from "../../database/client";
import { fishScopeFilter } from "../fish/scope";
import { libraryScopeClauses } from "../library-retrieval";
import {
  EntityIndex,
  mergeDuplicateEntities,
  resolveEntities,
} from "./entities";
import {
  consolidate,
  EXTRACTOR_VERSION,
  extractionPrompt,
  parseExtraction,
} from "./extract";
import type {
  Evidence,
  ExtractedFact,
  ExtractionPrompt,
  KnownMemory,
} from "./extract";
import { FACT_KINDS, memoryEvidence, memoryMarks } from "./format";
import type { MemoryUnit } from "./format";
import { searchMemory } from "./memory-index";
import type { RememberInput, RememberResult } from "./memory-writer";
import { saveExcerpts } from "./reflect";

/** Saves one fish reads in a run, newest first, and how many go to the model at once. */
const SAVES_PER_RUN = 24;
const SAVES_PER_CALL = 8;
/** Chats one fish reads in a run, each one piece of evidence. */
const CHATS_PER_RUN = 6;
/** Model calls in one run across every fish, so a large Library costs the same per run as a small one. */
export const CALLS_PER_RUN = 6;
const EVIDENCE_CHARS = 1200;
const KNOWN_MEMORIES = 10;
const CANDIDATES = 5;

/** The actor on every unit extraction writes, naming the fish whose model and scope it used. */
export function extractorActor(fishId: string): string {
  return `extractor:${fishId}`;
}

export function isExtractor(actor: string): boolean {
  return actor === "extractor" || actor.startsWith("extractor:");
}

export interface ExtractionDependencies {
  db: Db;
  libraryId: string;
  listFish(): Array<Fish>;
  /** The fish's model's reply, or null when it has no model to call. */
  generate(fish: Fish, input: ExtractionPrompt): Promise<string | null>;
  remember(input: RememberInput): Promise<RememberResult>;
  now(): number;
}

/**
 * What each fish has read, so a run picks up where the last stopped. It's in
 * the index, not the Library: a rebuilt index reads again, and consolidation
 * turns the repeats into observations rather than copies.
 */
function ensureLedger(sqlite: Database.Database): void {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS memory_extracted (
    source TEXT NOT NULL,
    id TEXT NOT NULL,
    fish_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    upto INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL,
    PRIMARY KEY (source, id, fish_id)
  ) WITHOUT ROWID`);
}

function markRead(
  sqlite: Database.Database,
  entry: { source: "save" | "chat"; id: string; fishId: string; upto: number },
  at: number,
): void {
  sqlite
    .prepare(
      `INSERT INTO memory_extracted (source, id, fish_id, version, upto, at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (source, id, fish_id) DO UPDATE SET
         version = excluded.version, upto = excluded.upto, at = excluded.at`,
    )
    .run(
      entry.source,
      entry.id,
      entry.fishId,
      EXTRACTOR_VERSION,
      entry.upto,
      at,
    );
}

const SaveRowSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  url: z.string().nullable(),
});

/**
 * Saves a fish may learn from and hasn't yet: inside its folders or tags,
 * finished, out of the Trash and not possibly sensitive. A fish with no
 * scope reads none, so learning from Saves always names what it covers.
 */
function unreadSaves(
  deps: ExtractionDependencies,
  fish: Fish,
  limit: number,
): Array<Evidence> {
  const filter = fishScopeFilter(fish.scope);
  if (!filter || limit <= 0) return [];
  const rows = z.array(SaveRowSchema).parse(
    deps.db
      .select({ id: saves.id, title: saves.title, url: saves.url })
      .from(saves)
      .where(
        and(
          ...libraryScopeClauses({ filter }),
          isNull(saves.deletedAt),
          eq(saves.status, "complete"),
          or(
            isNull(saves.sensitiveScore),
            lt(saves.sensitiveScore, POSSIBLE_SENSITIVE_THRESHOLD),
          ),
          sql`NOT EXISTS (SELECT 1 FROM memory_extracted m WHERE m.source = 'save' AND m.id = ${saves.id} AND m.fish_id = ${fish.id} AND m.version >= ${EXTRACTOR_VERSION})`,
        ),
      )
      .orderBy(desc(saves.savedAt))
      .limit(limit)
      .all(),
  );
  const texts = saveExcerpts(
    deps.db.$raw,
    rows.map((row) => row.id),
    EVIDENCE_CHARS,
  );
  return rows.map((row, index) => ({
    ref: `s${index + 1}`,
    source: "save" as const,
    id: row.id,
    text: [row.title, row.url, texts.get(row.id)].filter(Boolean).join("\n"),
  }));
}

const ChatRowSchema = z.object({
  chat: z.string(),
  content: z.string(),
  at: z.number(),
});

/**
 * The person's own messages to a fish since the last run, one chat to a piece
 * of evidence. Routine prompts are Pond's words, not theirs, and are left out.
 */
function unreadChats(
  sqlite: Database.Database,
  fish: Fish,
): Array<Evidence & { upto: number }> {
  const rows = z.array(ChatRowSchema).parse(
    sqlite
      .prepare(
        `SELECT m.chat_id AS chat, m.content, m.created_at AS at
         FROM agent_messages m
         JOIN agent_chat_fish f ON f.chat_id = m.chat_id AND f.fish_id = ?
         LEFT JOIN memory_extracted e
           ON e.source = 'chat' AND e.id = m.chat_id AND e.fish_id = f.fish_id
         WHERE m.role = 'user'
           AND json_extract(coalesce(m.metadata, '{}'), '$.routine') IS NULL
           AND m.created_at > coalesce(e.upto, 0)
         ORDER BY m.created_at DESC`,
      )
      .all(fish.id),
  );
  const chats = new Map<string, { texts: Array<string>; upto: number }>();
  for (const row of rows) {
    const chat = chats.get(row.chat);
    if (chat) {
      chat.texts.unshift(row.content);
    } else if (chats.size < CHATS_PER_RUN) {
      chats.set(row.chat, { texts: [row.content], upto: row.at });
    }
  }
  return [...chats].map(([id, chat], index) => {
    const text = chat.texts.join("\n---\n");
    return {
      ref: `c${index + 1}`,
      source: "chat" as const,
      id,
      /** The newest words matter most when a long chat is cut. */
      text: text.length > EVIDENCE_CHARS ? text.slice(-EVIDENCE_CHARS) : text,
      upto: chat.upto,
    };
  });
}

/** Memories near the evidence, so the model can say when a new fact disagrees with one. */
function knownNear(
  sqlite: Database.Database,
  evidence: ReadonlyArray<Evidence>,
): Array<KnownMemory> {
  const query = evidence
    .map((item) => item.text.slice(0, 160))
    .join(" ")
    .slice(0, 1200);
  return searchMemory(sqlite, {
    query,
    limit: KNOWN_MEMORIES,
    kinds: ["world", "experience", "preference", "observation"],
  }).map((hit, index) => ({
    ref: `m${index + 1}`,
    id: hit.unit.id,
    text: hit.unit.body.slice(0, 300),
  }));
}

function union(...lists: ReadonlyArray<ReadonlyArray<string>>): Array<string> {
  return [...new Set(lists.flat())];
}

type Outcome = "added" | "observed" | "known" | "failed";

/** Written by extraction and not since confirmed by the person, so extraction may merge it away. */
function learnedByExtraction(unit: MemoryUnit): boolean {
  return isExtractor(unit.actor) && !memoryMarks(unit).confirmedAt;
}

async function write(
  deps: ExtractionDependencies,
  fish: Fish,
  fact: ExtractedFact,
  entities: EntityIndex,
): Promise<Outcome> {
  const sqlite = deps.db.$raw;
  const superseded = new Set(
    z
      .array(z.object({ supersedes: z.string() }))
      .parse(
        sqlite
          .prepare(
            "SELECT supersedes FROM memory_units WHERE supersedes IS NOT NULL",
          )
          .all(),
      )
      .map((row) => row.supersedes),
  );
  const candidates = searchMemory(sqlite, {
    query: fact.text,
    limit: CANDIDATES,
    kinds: FACT_KINDS,
    /** A fact the person forgot or marked stale reads as known, so it isn't learned again. */
    includeRetired: true,
  })
    .map((hit) => hit.unit)
    .filter((unit) => !superseded.has(unit.id));
  const decision = consolidate(fact, candidates, isExtractor);
  if (decision.action === "known") return "known";
  const actor = extractorActor(fish.id);
  const linkEntities = () =>
    resolveEntities(entities, fact.entities, {
      libraryId: deps.libraryId,
      actor,
      remember: (input) => deps.remember(input),
    });
  if (decision.action === "add") {
    const about = await linkEntities();
    const result = await deps.remember({
      libraryId: deps.libraryId,
      kind: fact.kind,
      actor,
      body: fact.text,
      saves: fact.saves,
      chats: fact.chats,
      contradicts: fact.contradicts.length ? fact.contradicts : undefined,
      entities: about.length ? about : undefined,
    });
    return result.ok ? "added" : "failed";
  }
  const unit = decision.unit;
  const held = memoryEvidence(unit);
  const saveIds = union(unit.saves, fact.saves);
  const chats = union(held.chats, fact.chats);
  /** The same evidence read again says nothing new. */
  if (
    saveIds.length === unit.saves.length &&
    chats.length === held.chats.length
  ) {
    return "known";
  }
  const contradicts = union(held.contradicts, fact.contradicts);
  const linked = union(held.entities, await linkEntities());
  const result = await deps.remember({
    libraryId: deps.libraryId,
    kind: "observation",
    scope: unit.scope,
    actor,
    body: fact.text,
    saves: saveIds,
    chats: chats.length ? chats : undefined,
    contradicts: contradicts.length ? contradicts : undefined,
    entities: linked.length ? linked : undefined,
    supersedes: unit.id,
  });
  return result.ok ? "observed" : "failed";
}

export interface ExtractionReport {
  calls: number;
  added: number;
  observed: number;
  known: number;
  failed: number;
  /** Entities extraction wrote twice, merged into one. */
  mergedEntities: number;
}

/**
 * Reads what fish that learn haven't read yet and writes the durable facts in
 * it to memory. Learning is off until the person turns it on for a fish, for
 * its Saves, its chats or both. Each run makes at most `CALLS_PER_RUN` model
 * calls; whatever is left waits for the next run.
 */
export async function runMemoryExtraction(
  deps: ExtractionDependencies,
): Promise<ExtractionReport> {
  const report: ExtractionReport = {
    calls: 0,
    added: 0,
    observed: 0,
    known: 0,
    failed: 0,
    mergedEntities: 0,
  };
  const learning = deps
    .listFish()
    .filter((fish) => fish.learn?.saves || fish.learn?.chats);
  if (learning.length === 0) return report;
  const sqlite = deps.db.$raw;
  ensureLedger(sqlite);
  const entities = new EntityIndex(sqlite);
  report.mergedEntities = await mergeDuplicateEntities(
    entities,
    learnedByExtraction,
    {
      libraryId: deps.libraryId,
      actor: "extractor",
      remember: (input) => deps.remember(input),
    },
  );

  const read = async (
    fish: Fish,
    evidence: ReadonlyArray<Evidence>,
  ): Promise<boolean> => {
    const known = knownNear(sqlite, evidence);
    const reply = await deps.generate(fish, extractionPrompt(evidence, known));
    if (reply === null) return false;
    report.calls += 1;
    for (const fact of parseExtraction(reply, evidence, known)) {
      report[await write(deps, fish, fact, entities)] += 1;
    }
    return true;
  };

  for (const fish of learning) {
    try {
      if (fish.learn?.chats && report.calls < CALLS_PER_RUN) {
        const chats = unreadChats(sqlite, fish);
        if (chats.length) {
          if (!(await read(fish, chats))) continue;
          for (const chat of chats) {
            markRead(
              sqlite,
              { source: "chat", id: chat.id, fishId: fish.id, upto: chat.upto },
              deps.now(),
            );
          }
        }
      }
      if (!fish.learn?.saves) continue;
      const room = (CALLS_PER_RUN - report.calls) * SAVES_PER_CALL;
      const unread = unreadSaves(deps, fish, Math.min(SAVES_PER_RUN, room));
      for (let start = 0; start < unread.length; start += SAVES_PER_CALL) {
        if (report.calls >= CALLS_PER_RUN) break;
        const batch = unread
          .slice(start, start + SAVES_PER_CALL)
          .map((item, index) => ({ ...item, ref: `s${index + 1}` }));
        if (!(await read(fish, batch))) break;
        for (const save of batch) {
          markRead(
            sqlite,
            { source: "save", id: save.id, fishId: fish.id, upto: 0 },
            deps.now(),
          );
        }
      }
    } catch (cause) {
      log.warn("[pond memory] extraction failed for a fish", fish.id, cause);
    }
  }
  return report;
}
