import { POSSIBLE_SENSITIVE_THRESHOLD } from "@pond/schema/content-safety";
import type Database from "better-sqlite3";
import { z } from "zod";
import { LOCKED_NOTE_KIND } from "../../../shared/locked-note";
import { toFtsMatchQuery } from "../keyword-query";
import { walkRelations } from "../relations/walk";
import type { RelationLink } from "../relations/walk";
import { isRetired, memoryEvidence } from "./format";
import { getMemoryUnit, listMemoryUnits } from "./memory-index";
import { recallMemory, RECALL_MAX_TOKENS, RECALL_MIN_TOKENS } from "./recall";
import type { RecallDeps, RecalledMemory, RecalledSave } from "./recall";

export const REFLECT_DEFAULT_TOKENS = 3000;
/** Saves whose text comes back with the memory that cites them. */
const OPENING_SAVES = 8;
const OPENING_CHARS = 800;
/** Passages the person kept, and how much of each comes back. */
const KEPT_PASSAGES = 8;
const KEPT_CHARS = 600;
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

/** A Save the answer can cite: what memory says it holds, and the start of its own text. */
export type ReflectedSave = RecalledSave & {
  /** Memories that cite it, by id. Empty for a Save reached through a relation. */
  citedBy: Array<string>;
  /** Left out for a Save that may be sensitive, or that has no text. */
  opening?: string;
};

/** A passage the person kept from a Save, as they kept it. */
export type KeptPassage = {
  /** The Excerpt's id; its whole text is at pond://excerpt/{id}. */
  id: string;
  saveId: string;
  text: string;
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
  /** Passages the person kept that match the question or come from a cited Save. */
  kept: Array<KeptPassage>;
  /** Matching memories left out because the budget ran out. */
  omitted: number;
};

const OpeningRowSchema = z.object({
  id: z.string(),
  sensitive: z.number().nullable(),
  text: z.string().nullable(),
});

/**
 * The start of a Save's own words: its note, description, captions, text in
 * images, transcript and PDF text. A Save that may be sensitive, is in the
 * Trash, or is a locked Note has none.
 */
export function saveOpenings(
  sqlite: Database.Database,
  ids: ReadonlyArray<string>,
  chars = OPENING_CHARS,
): Map<string, string> {
  if (ids.length === 0) return new Map();
  const rows = z.array(OpeningRowSchema).parse(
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

const KeptRowSchema = z.object({
  id: z.string(),
  saveId: z.string(),
  body: z.string(),
});

function shortened(text: string, chars: number): string {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  return flat.length > chars ? `${flat.slice(0, chars - 1).trimEnd()}…` : flat;
}

/** The question as an FTS query that matches any of its words, or null for one with none. */
function anyWords(question: string): string | null {
  try {
    return toFtsMatchQuery(question, "any");
  } catch {
    return null;
  }
}

/**
 * Passages the person kept that match `question`, then those kept from the
 * cited Saves. Only from Saves `admit` lets the reader see, never from one
 * in the Trash or that may be sensitive.
 */
async function keptPassages(
  sqlite: Database.Database,
  question: string,
  cited: ReadonlyArray<string>,
  admit: RecallDeps["citeSaves"],
): Promise<Array<KeptPassage>> {
  /** A locked Note's Excerpts quote its words, so memory never reads them. */
  const live = `JOIN saves s ON s.id = e.source_id
    WHERE s.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM json_each(s.files) lf
        WHERE json_extract(lf.value, '$.kind') = '${LOCKED_NOTE_KIND}')
      AND (s.sensitive_score IS NULL OR s.sensitive_score < ?)`;
  const match = anyWords(question);
  const matching = match
    ? z.array(KeptRowSchema).parse(
        sqlite
          .prepare(
            `SELECT e.id, e.source_id AS saveId, e.body FROM excerpts_fts f
              JOIN excerpts e ON e.rowid = f.rowid ${live}
                AND excerpts_fts MATCH ?
              ORDER BY bm25(excerpts_fts) LIMIT ?`,
          )
          .all(POSSIBLE_SENSITIVE_THRESHOLD, match, KEPT_PASSAGES * 3),
      )
    : [];
  const fromCited = cited.length
    ? z.array(KeptRowSchema).parse(
        sqlite
          .prepare(
            `SELECT e.id, e.source_id AS saveId, e.body FROM excerpts e ${live}
                AND e.source_id IN (SELECT value FROM json_each(?))
              ORDER BY e.captured_at DESC LIMIT ?`,
          )
          .all(
            POSSIBLE_SENSITIVE_THRESHOLD,
            JSON.stringify(cited),
            KEPT_PASSAGES * 3,
          ),
      )
    : [];
  const rows = [
    ...new Map(
      [...matching, ...fromCited].map((row) => [row.id, row] as const),
    ).values(),
  ];
  const admitted = await admit([...new Set(rows.map((row) => row.saveId))]);
  return rows
    .filter((row) => admitted.has(row.saveId))
    .slice(0, KEPT_PASSAGES)
    .map((row) => ({
      id: row.id,
      saveId: row.saveId,
      text: shortened(row.body, KEPT_CHARS),
    }));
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
  const texts = saveOpenings(sqlite, [...cited.keys()].slice(0, OPENING_SAVES));
  const saves = [...cited.values()].map((save) => {
    const reflected: ReflectedSave = {
      ...save,
      citedBy: citedBy.get(save.id) ?? [],
    };
    const opening = texts.get(save.id);
    if (opening) reflected.opening = opening;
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
    kept: await keptPassages(
      sqlite,
      input.question,
      [...cited.keys()],
      deps.citeSaves,
    ),
    omitted: recall.omitted,
  };
}
