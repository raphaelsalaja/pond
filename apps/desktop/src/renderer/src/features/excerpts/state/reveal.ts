import type {
  Excerpt,
  ExcerptRect,
  ExcerptView,
  TextQuote,
} from "@shared/excerpt-contracts";

/** A passage waiting to be shown once its source opens. */
export interface PendingReveal {
  saveId: string;
  excerptId: string;
  /** Which viewer shows it: a Note passage, a PDF's, an image region or a clip. */
  kind: Excerpt["kind"];
  /** The file inside the Save the passage is in. */
  asset: string;
  /** Words to find, for a Note or PDF passage. */
  quote: TextQuote | null;
  hint: number | null;
  /** The PDF page, 1-based. */
  page: number | null;
  /** A region of the page or image, 0 to 1 from its top left. */
  rect: ExcerptRect | null;
  /** A stretch of a video or audio file, in seconds. */
  span: { start: number; end: number } | null;
}

let pending: PendingReveal | null = null;
const listeners = new Set<() => void>();

/** Where to show the Excerpt in its source: words as they read now when Pond found them, else as kept. */
export function revealFor(view: ExcerptView): PendingReveal {
  const { excerpt, match } = view;
  const base: PendingReveal = {
    saveId: excerpt.source,
    excerptId: excerpt.id,
    kind: excerpt.kind,
    asset: excerpt.asset,
    quote: null,
    hint: null,
    page: null,
    rect: null,
    span: null,
  };
  switch (excerpt.kind) {
    case "text":
    case "pdf-text": {
      const { quote } = excerpt.selector;
      return {
        ...base,
        quote: match ? { ...quote, exact: match.text } : quote,
        hint: match?.hint ?? null,
        page: excerpt.kind === "pdf-text" ? excerpt.selector.page : null,
      };
    }
    case "pdf-region":
      return {
        ...base,
        page: excerpt.selector.page,
        rect: excerpt.selector.rect,
      };
    case "image-region":
      return { ...base, rect: excerpt.selector.rect };
    case "time-span":
      return { ...base, span: excerpt.selector };
  }
}

export function setPendingReveal(next: PendingReveal | null): void {
  pending = next;
  for (const listener of listeners) listener();
}

/** Which file of this Save a pending passage is in, without taking it. */
export function pendingRevealAsset(saveId: string): string | null {
  return pending?.saveId === saveId ? pending.asset : null;
}

/** Takes the pending passage for this file of this Save, so it's shown once. */
export function takePendingReveal(
  saveId: string,
  asset?: string,
): PendingReveal | null {
  if (pending?.saveId !== saveId) return null;
  if (asset !== undefined && pending.asset !== asset) return null;
  const taken = pending;
  pending = null;
  return taken;
}

/** Takes the pending passage only when it's a Note's, so a Note never takes a PDF's or a clip's. */
export function takePendingNoteReveal(saveId: string): PendingReveal | null {
  if (pending?.saveId !== saveId || pending.kind !== "text") return null;
  return takePendingReveal(saveId);
}

export function onPendingReveal(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
