import { DERIVED_TEXT_FIELDS, isAgentStamp } from "@shared/derived-text";
import type { DerivedStamps } from "@shared/derived-text";
import type { SavesDerivedPatch } from "@shared/saves-contracts-shared";
import type { Save } from "@/features/saves/types";

/**
 * Agent text a person asked to replace, by Save. The stored stamp stays until
 * a local result lands, so a run that fails leaves the agent's text as it was.
 */
const replacing = new Map<string, DerivedStamps>();

/** Notes each agent stamp that `next` clears. Returns whether there was one. */
export function requestReplacement(save: Save, next: Save): boolean {
  let found = false;
  for (const [, model] of DERIVED_TEXT_FIELDS) {
    if (!isAgentStamp(save[model]) || next[model]) continue;
    replacing.set(save.id, {
      ...replacing.get(save.id),
      [model]: save[model],
    });
    found = true;
  }
  return found;
}

export function replacementFor(id: string): DerivedStamps | undefined {
  return replacing.get(id);
}

/** The Save as local models should judge it: stamps being replaced read as empty. */
export function asReplaceable(save: Save): Save {
  const stamps = replacing.get(save.id);
  if (!stamps) return save;
  const next = { ...save };
  for (const [, model] of DERIVED_TEXT_FIELDS) {
    if (stamps[model] && stamps[model] === save[model]) next[model] = null;
  }
  return next;
}

/** Forgets the requests a finished run answered, so a later pass leaves the text alone. */
export function finishReplacement(id: string, result: SavesDerivedPatch): void {
  const stamps = replacing.get(id);
  if (!stamps) return;
  const left = { ...stamps };
  for (const [, model] of DERIVED_TEXT_FIELDS) {
    if (model in result) delete left[model];
  }
  if (Object.keys(left).length > 0) replacing.set(id, left);
  else replacing.delete(id);
}
