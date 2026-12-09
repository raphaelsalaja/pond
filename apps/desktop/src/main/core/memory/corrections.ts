import type Database from "better-sqlite3";
import { z } from "zod";
import {
  entityKey,
  MemoryIdSchema,
  memoryEntity,
  memoryEvidence,
} from "./format";
import type { MemoryUnit } from "./format";
import { getMemoryUnit, reconcileMemory } from "./memory-index";
import type {
  MemoryWriter,
  RememberInput,
  RememberResult,
} from "./memory-writer";

/**
 * One correction the person makes in the memory view. Each one is a write to
 * the unit's file through the writer, never to the index alone, so it holds
 * when the index is deleted and rebuilt from `memory/`.
 */
export const MemoryCorrectionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("edit"),
    id: MemoryIdSchema,
    body: z.string().trim().min(1, "A memory needs some text."),
  }),
  /** The person vouches for it, so extraction treats it as theirs. */
  z.object({ action: z.literal("confirm"), id: MemoryIdSchema }),
  /** No longer true. Kept as history; recall and chats leave it out. */
  z.object({ action: z.literal("stale"), id: MemoryIdSchema }),
  /** Kept as a tombstone, so extraction never learns it again; recall, chats and the view leave it out. */
  z.object({ action: z.literal("forget"), id: MemoryIdSchema }),
  /** Takes back Mark Stale, Forget or Merge on this unit. */
  z.object({ action: z.literal("restore"), id: MemoryIdSchema }),
  /** `from` says the same as `id`: `id` keeps the evidence of both, `from` is retired into it. */
  z.object({
    action: z.literal("merge"),
    id: MemoryIdSchema,
    from: MemoryIdSchema,
  }),
  /** Takes one Save, chat or contradiction out of a unit's evidence. */
  z.object({
    action: z.literal("unlink"),
    id: MemoryIdSchema,
    link: z.enum(["save", "chat", "contradicts", "entity"]),
    target: z.string().min(1),
  }),
]);
export type MemoryCorrection = z.infer<typeof MemoryCorrectionSchema>;

/** Corrections are the person's own words about their memory. */
const ACTOR = "user";

function rewrite(
  unit: MemoryUnit,
  libraryId: string,
  change: Partial<RememberInput>,
): RememberInput {
  return {
    libraryId,
    id: unit.id,
    actor: ACTOR,
    body: unit.body,
    ...change,
  };
}

/**
 * Merging one entity into another keeps the absorbed one's name and aliases
 * as aliases of the kept one, so extraction finds it under every name.
 */
function mergedEntity(
  unit: MemoryUnit,
  from: MemoryUnit,
): Pick<RememberInput, "entity"> {
  if (unit.kind !== "entity" || from.kind !== "entity") return {};
  const kept = memoryEntity(unit);
  const absorbed = memoryEntity(from);
  const type = kept.type ?? absorbed.type;
  if (!type) return {};
  const own = entityKey(unit.title);
  const aliases = new Map<string, string>();
  for (const name of [...kept.aliases, from.title, ...absorbed.aliases]) {
    const key = entityKey(name);
    if (key && key !== own && !aliases.has(key)) aliases.set(key, name);
  }
  return { entity: { type, aliases: [...aliases.values()].slice(0, 20) } };
}

/** Applies one correction through `writer`, reading the unit from the index the writer keeps. */
export async function correctMemory(
  writer: MemoryWriter,
  binding: { sqlite: Database.Database; root: string },
  raw: MemoryCorrection,
  now: () => Date = () => new Date(),
): Promise<RememberResult> {
  const parsed = MemoryCorrectionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "That correction isn't valid.",
    };
  }
  const correction = parsed.data;
  await reconcileMemory(binding.sqlite, binding.root);
  const unit = getMemoryUnit(binding.sqlite, correction.id);
  if (!unit) return { ok: false, error: "No memory has that id." };
  const at = now().toISOString();
  const libraryId = writer.libraryId;
  switch (correction.action) {
    case "edit":
      return writer.remember(
        rewrite(unit, libraryId, { body: correction.body }),
      );
    case "confirm":
      return writer.remember(
        rewrite(unit, libraryId, { marks: { confirmedAt: at, staleAt: null } }),
      );
    case "stale":
      return writer.remember(
        rewrite(unit, libraryId, { marks: { staleAt: at } }),
      );
    case "forget":
      return writer.remember(
        rewrite(unit, libraryId, { marks: { forgottenAt: at } }),
      );
    case "restore":
      return writer.remember(
        rewrite(unit, libraryId, {
          marks: { staleAt: null, forgottenAt: null, mergedInto: null },
        }),
      );
    case "merge": {
      if (correction.from === unit.id) {
        return { ok: false, error: "Choose another memory to merge." };
      }
      const from = getMemoryUnit(binding.sqlite, correction.from);
      if (!from) return { ok: false, error: "No memory has that id." };
      const kept = memoryEvidence(unit);
      const absorbed = memoryEvidence(from);
      const chats = [...new Set([...kept.chats, ...absorbed.chats])];
      const contradicts = [
        ...new Set([...kept.contradicts, ...absorbed.contradicts]),
      ].filter((id) => id !== unit.id && id !== from.id);
      const entities = [
        ...new Set([...kept.entities, ...absorbed.entities]),
      ].filter((id) => id !== unit.id && id !== from.id);
      /** The kept unit takes the evidence first, so a failure leaves two live units rather than one with less evidence. */
      const merged = await writer.remember(
        rewrite(unit, libraryId, {
          saves: [...new Set([...unit.saves, ...from.saves])],
          chats,
          contradicts,
          entities,
          ...mergedEntity(unit, from),
        }),
      );
      if (!merged.ok) return merged;
      const retired = await writer.remember(
        rewrite(from, libraryId, { marks: { mergedInto: unit.id } }),
      );
      return retired.ok ? merged : retired;
    }
    case "unlink": {
      const evidence = memoryEvidence(unit);
      const drop = (ids: ReadonlyArray<string>) =>
        ids.filter((id) => id !== correction.target);
      return writer.remember(
        rewrite(
          unit,
          libraryId,
          correction.link === "save"
            ? { saves: drop(unit.saves) }
            : correction.link === "chat"
              ? { chats: drop(evidence.chats) }
              : correction.link === "entity"
                ? { entities: drop(evidence.entities) }
                : { contradicts: drop(evidence.contradicts) },
        ),
      );
    }
  }
}
