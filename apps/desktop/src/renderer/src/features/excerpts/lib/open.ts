import type { ExcerptView } from "@shared/excerpt-contracts";
import { excerptLinkTarget } from "@shared/library-links";
import { openSave } from "@/features/saves/navigation";
import { notify } from "@/shared/lib/toast";
import { revealFor, setPendingReveal } from "../state/reveal";
import { canOpenSource, excerptStateDescription } from "./state-copy";

/** Opens the Excerpt's source with its passage shown, or says why it can't. */
export function openExcerptSource(view: ExcerptView): void {
  if (!canOpenSource(view.state)) {
    notify({
      id: "excerpt-open",
      title: "Couldn't open the passage",
      description: excerptStateDescription(view.state) ?? undefined,
    });
    return;
  }
  setPendingReveal(revealFor(view));
  openSave(view.excerpt.source);
}

async function readExcerpt(id: string): Promise<ExcerptView | null> {
  const view = await window.pond
    .query("excerpts.get", { id })
    .catch(() => null);
  if (!view) {
    notify({
      id: "excerpt-open",
      title: "Couldn't find that Excerpt",
      description: "It may have been deleted.",
    });
  }
  return view;
}

/** Reads an Excerpt and opens its passage. */
export async function openExcerpt(id: string): Promise<void> {
  const view = await readExcerpt(id);
  if (view) openExcerptSource(view);
}

/**
 * For the `/excerpt/<id>` route: readies the passage to be shown and says
 * which Save to open, or null when it can't be opened.
 */
export async function resolveExcerptRoute(id: string): Promise<string | null> {
  const view = await readExcerpt(id);
  if (!view) return null;
  if (!canOpenSource(view.state)) {
    openExcerptSource(view);
    return null;
  }
  setPendingReveal(revealFor(view));
  return view.excerpt.source;
}

/**
 * Opens a `pond://excerpt/` link clicked in the app. False for any other
 * link, so the caller handles it.
 */
export function openExcerptLink(href: string): boolean {
  const target = excerptLinkTarget(href);
  if (!target) return false;
  if (target.library && target.library !== window.pond.libraryId()) {
    notify({
      id: "excerpt-open",
      title: "This link belongs to another Library",
      description: "Open its Library, then open the link again.",
    });
    return true;
  }
  void openExcerpt(target.id);
  return true;
}
