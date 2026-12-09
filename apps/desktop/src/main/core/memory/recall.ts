import type Database from "better-sqlite3";
import { z } from "zod";
import { FACT_KINDS, MEMORY_KINDS } from "./format";
import type { MemoryKind, MemoryUnit } from "./format";
import { searchMemory } from "./memory-index";
import type { MemorySearchInput } from "./memory-index";

export const RECALL_DEFAULT_TOKENS = 1500;
export const RECALL_MIN_TOKENS = 100;
export const RECALL_MAX_TOKENS = 8000;

/** Candidates ranked before packing; more than any budget can hold. */
const CANDIDATES = 60;

export const RecallInputSchema = z.object({
  query: z.string().trim().min(1).max(2000),
  maxTokens: z
    .number()
    .int()
    .min(RECALL_MIN_TOKENS)
    .max(RECALL_MAX_TOKENS)
    .default(RECALL_DEFAULT_TOKENS),
  scopes: z.array(z.string().trim().min(1)).max(20).optional(),
  kinds: z.array(z.enum(MEMORY_KINDS)).max(MEMORY_KINDS.length).optional(),
});
export type RecallInput = z.input<typeof RecallInputSchema>;

/** A Save a memory cites, enough for an agent to name it and open it. A type, not an interface, so it passes as JSON. */
export type RecalledSave = {
  id: string;
  title: string | null;
  url: string;
};

/** Empty fields are left out: every token here counts against the agent's budget. */
export type RecalledMemory = {
  id: string;
  kind: MemoryKind;
  scope: string;
  /** Only when the file has a heading or a name of its own, not when it's just the id. */
  title?: string;
  text: string;
  occurredAt?: string;
  recordedAt: string;
  actor: string;
  saves?: Array<RecalledSave>;
  /** True when the text was cut to fit the budget; read the unit for all of it. */
  truncated?: true;
};

export interface Recall {
  memories: Array<RecalledMemory>;
  /** Tokens the packed memories use, never more than `maxTokens`. */
  tokens: number;
  maxTokens: number;
  /** Matches left out because the budget ran out. */
  omitted: number;
}

export interface RecallDeps {
  /** Live Saves by id; ids that aren't live are left out of citations. */
  citeSaves: (
    ids: ReadonlyArray<string>,
  ) => Promise<ReadonlyMap<string, RecalledSave>>;
  /** The query's embedding from the model the stored vectors use, or null when semantic search is off. */
  vector: ArrayLike<number> | null;
}

function recalled(
  unit: MemoryUnit,
  cited: ReadonlyMap<string, RecalledSave>,
): RecalledMemory {
  const memory: RecalledMemory = {
    id: unit.id,
    kind: unit.kind,
    scope: unit.scope,
    text: unit.body,
    recordedAt: unit.recordedAt,
    actor: unit.actor,
  };
  if (unit.title !== unit.id) memory.title = unit.title;
  if (unit.occurredAt) memory.occurredAt = unit.occurredAt;
  const saves = unit.saves.flatMap((id) => cited.get(id) ?? []);
  if (saves.length) memory.saves = saves;
  return memory;
}

/** The parts of gpt-tokenizer recall uses, loaded on the first recall. */
interface Tokenizer {
  countTokens: (text: string) => number;
  encode: (text: string) => Array<number>;
  decode: (tokens: Array<number>) => string;
}

/** Counted the way the result is sent, so the budget holds for what the agent reads. */
function cost(tokenizer: Tokenizer, memory: RecalledMemory): number {
  return tokenizer.countTokens(JSON.stringify(memory));
}

/** Cuts the text so the whole entry fits in `budget`, or null when even its fields don't. */
function shortened(
  tokenizer: Tokenizer,
  memory: RecalledMemory,
  budget: number,
): RecalledMemory | null {
  const bare = cost(tokenizer, { ...memory, text: "", truncated: true });
  const room = budget - bare - 8;
  if (room <= 0) return null;
  const tokens = tokenizer.encode(memory.text);
  let keep = Math.min(tokens.length, room);
  while (keep > 0) {
    const cut = {
      ...memory,
      text: `${tokenizer.decode(tokens.slice(0, keep)).trimEnd()}…`,
      truncated: true as const,
    };
    if (cost(tokenizer, cut) <= budget) return cut;
    keep = Math.floor(keep * 0.9);
  }
  return null;
}

/**
 * Finds memory for `query` by keyword and meaning, best first, and packs as
 * much as fits in `maxTokens`: whole units while they fit, then smaller ones
 * further down that still do. If not even the best match fits, its text is
 * cut. A unit another match supersedes is left out, so an agent never reads
 * a stale fact beside the one that replaced it.
 */
export async function recallMemory(
  sqlite: Database.Database,
  raw: RecallInput,
  deps: RecallDeps,
): Promise<Recall> {
  const input = RecallInputSchema.parse(raw);
  const search: MemorySearchInput = { query: input.query, limit: CANDIDATES };
  if (input.scopes) search.scopes = input.scopes;
  /** An `entity` unit is only a name; recall finds the facts about it instead. */
  search.kinds = input.kinds ?? FACT_KINDS;
  if (deps.vector) search.vector = deps.vector;
  const hits = searchMemory(sqlite, search);
  const replaced = new Set(
    hits.flatMap((hit) => (hit.unit.supersedes ? [hit.unit.supersedes] : [])),
  );
  const units = hits
    .map((hit) => hit.unit)
    .filter((unit) => !replaced.has(unit.id));
  return packMemory(units, input.maxTokens, deps);
}

/**
 * Packs units, in the order given, into `maxTokens`: whole units while they
 * fit, then smaller ones further down that still do. If not even the first
 * fits, its text is cut. Shared by `recallMemory` and the memory a chat
 * starts with.
 */
export async function packMemory(
  units: ReadonlyArray<MemoryUnit>,
  maxTokens: number,
  deps: Pick<RecallDeps, "citeSaves">,
): Promise<Recall> {
  /** The encoding tables are large, so they load on the first recall rather than at startup. */
  const tokenizer = await import("gpt-tokenizer");
  const cited = await deps.citeSaves([
    ...new Set(units.flatMap((unit) => unit.saves)),
  ]);

  const memories: Array<RecalledMemory> = [];
  let tokens = 0;
  let omitted = 0;
  for (const unit of units) {
    const memory = recalled(unit, cited);
    const left = maxTokens - tokens;
    const whole = cost(tokenizer, memory);
    if (whole <= left) {
      memories.push(memory);
      tokens += whole;
      continue;
    }
    const cut =
      memories.length === 0 ? shortened(tokenizer, memory, left) : null;
    if (cut) {
      memories.push(cut);
      tokens += cost(tokenizer, cut);
      continue;
    }
    omitted += 1;
  }
  return { memories, tokens, maxTokens, omitted };
}
