import { POSSIBLE_SENSITIVE_THRESHOLD } from "@pond/schema/content-safety";
import type Database from "better-sqlite3";
import { z } from "zod";
import { LOCKED_NOTE_KIND } from "../../../shared/locked-note";
import { walkRelations } from "../relations/walk";
import type { RelationLink } from "../relations/walk";
import { isRetired, memoryEvidence } from "./format";
import { getMemoryUnit, listMemoryUnits } from "./memory-index";
import { recallMemory, RECALL_MAX_TOKENS, RECALL_MIN_TOKENS } from "./recall";
import type { RecallDeps, RecalledMemory, RecalledSave } from "./recall";

export const REFLECT_DEFAULT_TOKENS = 3000;
/** Saves whose text comes back with the memory that cites them. */
const EXCERPT_SAVES = 8;
const EXCERPT_CHARS = 800;
/** Saves reached from the cited ones through their relations. */
const RELATED_SAVES = 8;

export const ReflectInputSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  maxTokens: z
    .number()
    .int()
    .min(RECALL_MIN_TOKENS)
    .max(RECALL_MAX_TOKENS)
    .default(REFLECT_DEFAULT_TOKENS),
  scopes: z.array(z.string().trim().min(1)).max(20).optional(),
});
export type ReflectInput = z.input<typeof ReflectInputSchema>;

/** A Save the answer can cite: what memory says it holds, and a short excerpt of its own text. */
export type ReflectedSave = RecalledSave & {
  /** Memories that cite it, by id. Empty for a Save reached through a relation. */
  citedBy: Array<string>;
  /** Left out for a Save that may be sensitive, or that has no text. */
  excerpt?: string;
};

export type RelatedSave = RecalledSave & {
  /** How it relates to `from`, such as `split` or `mentioned-by`. */
  link: RelationLink;
  from: string;
};

/** Two memories that disagree. Pond never picks one; the answer should say both. */
export type Contradiction = {
  id: string;
  contradicts: string;
  text: string;
  actor: string;
  recordedAt: string;
};

export type Reflection = {
  question: string;
  memories: Array<RecalledMemory>;
  saves: Array<ReflectedSave>;
  related: Array<RelatedSave>;
  contradictions: Array<Contradiction>;
  /** Matching memories left out because the budget ran out. */
  omitted: number;
};

const ExcerptRowSchema = z.object({
  id: z.string(),
  sensitive: z.number().nullable(),
  text: z.string().nullable(),
});

/**
 * The start of a Save's own words: its note, description, captions, text in
 * images, transcript and PDF text. A Save that may be sensitive, is in the
 * Trash, or is a locked Note has none.
 */
export function saveExcerpts(
  sqlite: Database.Database,
  ids: ReadonlyArray<string>,
  chars = EXCERPT_CHARS,
): Map<string, string> {
  if (ids.length === 0) return new Map();
  const rows = z.array(ExcerptRowSchema).parse(
    sqlite
      .prepare(
        `SELECT s.id, s.sensitive_score AS sensitive,
          substr(concat_ws(' ', s.notes, s.description, s.caption, s.ocr_text, s.transcript,
            (SELECT substr(d.body, 1, ?) FROM save_document_text d WHERE d.save_id = s.id)), 1, ?) AS text
        FROM saves s WHERE s.id IN (SELECT value FROM json_each(?)) AND s.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM json_each(s.files) f WHERE json_extract(f.value, '$.kind') = ?)`,
      )
      .all(chars * 2, chars * 4, JSON.stringify(ids), LOCKED_NOTE_KIND),
  );
  const found = new Map<string, string>();
  for (const row of rows) {
    if ((row.sensitive ?? 0) >= POSSIBLE_SENSITIVE_THRESHOLD) continue;
    const text = (row.text ?? "").replaceAll(/\s+/g, " ").trim();
    if (!text) continue;
    found.set(
      row.id,
      text.length > chars ? `${text.slice(0, chars - 1).trimEnd()}…` : text,
    );
  }
  return found;
}

function contradictionsAmong(
  sqlite: Database.Database,
  ids: ReadonlySet<string>,
): Array<Contradiction> {
  const found = new Map<string, Contradiction>();
  const add = (id: string, other: string) => {
    const unit = getMemoryUnit(sqlite, id);
    if (!unit || isRetired(unit) || found.has(`${id}>${other}`)) return;
    found.set(`${id}>${other}`, {
      id,
      contradicts: other,
      text: unit.body,
      actor: unit.actor,
      recordedAt: unit.recordedAt,
    });
  };
  for (const unit of listMemoryUnits(sqlite)) {
    for (const other of memoryEvidence(unit).contradicts) {
      if (ids.has(unit.id) || ids.has(other)) {
        add(unit.id, other);
        add(other, unit.id);
      }
    }
  }
  return [...found.values()];
}

/**
 * Gathers what an answer to `question` needs: the memories recall finds, the
 * text of the Saves they cite, Saves related to those, and any memories that
 * disagree with them. It doesn't write the answer: the agent or fish asking
 * does, citing memory ids and Saves, and names both sides of a contradiction.
 */
export async function reflectMemory(
  sqlite: Database.Database,
  raw: ReflectInput,
  /** `citeSaves` decides which Saves the reader may see, for related Saves too. */
  deps: RecallDeps,
): Promise<Reflection> {
  const input = ReflectInputSchema.parse(raw);
  const recall = await recallMemory(
    sqlite,
    { query: input.question, maxTokens: input.maxTokens, scopes: input.scopes },
    deps,
  );
  const citedBy = new Map<string, Array<string>>();
  const cited = new Map<string, RecalledSave>();
  for (const memory of recall.memories) {
    for (const save of memory.saves ?? []) {
      cited.set(save.id, save);
      citedBy.set(save.id, [...(citedBy.get(save.id) ?? []), memory.id]);
    }
  }
  const texts = saveExcerpts(sqlite, [...cited.keys()].slice(0, EXCERPT_SAVES));
  const saves = [...cited.values()].map((save) => {
    const reflected: ReflectedSave = {
      ...save,
      citedBy: citedBy.get(save.id) ?? [],
    };
    const excerpt = texts.get(save.id);
    if (excerpt) reflected.excerpt = excerpt;
    return reflected;
  });

  const steps = walkRelations(sqlite, [...cited.keys()], {
    limit: RELATED_SAVES * 3,
  });
  const reached = await deps.citeSaves(steps.map((step) => step.id));
  const related = steps
    .flatMap((step) => {
      const save = reached.get(step.id);
      return save ? [{ ...save, link: step.link, from: step.from }] : [];
    })
    .slice(0, RELATED_SAVES);

  return {
    question: input.question,
    memories: recall.memories,
    saves,
    related,
    contradictions: contradictionsAmong(
      sqlite,
      new Set(recall.memories.map((memory) => memory.id)),
    ),
    omitted: recall.omitted,
  };
}
