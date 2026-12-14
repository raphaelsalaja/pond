import type { ExcerptView, TextQuote } from "@shared/excerpt-contracts";

/** A passage waiting to be shown once its source opens. */
export interface PendingReveal {
  saveId: string;
  excerptId: string;
  quote: TextQuote;
  hint: number | null;
}

let pending: PendingReveal | null = null;
const listeners = new Set<() => void>();

/** The words to look for in the source: as they read now when Pond found them, else as kept. */
export function revealFor(view: ExcerptView): PendingReveal | null {
  const { excerpt, match } = view;
  if (excerpt.kind !== "text" && excerpt.kind !== "pdf-text") return null;
  const { quote } = excerpt.selector;
  return {
    saveId: excerpt.source,
    excerptId: excerpt.id,
    quote: match ? { ...quote, exact: match.text } : quote,
    hint: match?.hint ?? null,
  };
}

export function setPendingReveal(next: PendingReveal | null): void {
  pending = next;
  for (const listener of listeners) listener();
}

/** Takes the pending passage for this Save, so it's shown once. */
export function takePendingReveal(saveId: string): PendingReveal | null {
  if (pending?.saveId !== saveId) return null;
  const taken = pending;
  pending = null;
  return taken;
}

export function onPendingReveal(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
