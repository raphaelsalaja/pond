export const AGENT_DERIVED_MODEL_PREFIX = "agent:";
/** Stamps a transcript taken from the site's own captions. */
export const CAPTIONS_TRANSCRIPT_MODEL = "captions";
export const MAX_CAPTION_CHARACTERS = 500;
export const MAX_OCR_CHARACTERS = 16_000;

export const DERIVED_TEXT_FIELDS = [
  ["caption", "captionModel"],
  ["ocrText", "ocrModel"],
  ["transcript", "transcriptModel"],
] as const;

export type DerivedTextField = (typeof DERIVED_TEXT_FIELDS)[number][0];
export type DerivedStampField = (typeof DERIVED_TEXT_FIELDS)[number][1];
/** Who made each text: a local model's version, `captions`, or `agent:` and a model name. */
export type DerivedStamps = Partial<Record<DerivedStampField, string | null>>;

export function isAgentStamp(
  stamp: string | null | undefined,
): stamp is `agent:${string}` {
  return stamp?.startsWith(AGENT_DERIVED_MODEL_PREFIX) === true;
}

/**
 * A local model's result without the fields an agent holds. `replaces` names
 * the agent stamps a person asked to replace; a stamp written since then
 * doesn't match, so the newer text stays. An empty result never replaces text:
 * local models also report a file they couldn't read that way.
 */
export function withoutAgentHeld<
  T extends Partial<Record<DerivedTextField | DerivedStampField, unknown>>,
>(patch: T, current: DerivedStamps, replaces: DerivedStamps = {}): T {
  const next = { ...patch };
  for (const [text, model] of DERIVED_TEXT_FIELDS) {
    const stamp = current[model];
    if (!isAgentStamp(stamp)) continue;
    if (patch[text] && stamp === replaces[model]) continue;
    delete next[text];
    delete next[model];
  }
  return next;
}
