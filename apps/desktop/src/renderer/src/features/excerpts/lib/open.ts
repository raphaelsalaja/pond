import type { ExcerptView } from "@shared/excerpt-contracts";
import { openSave } from "@/features/saves/navigation";

/** Opens the Excerpt's source. */
export function openExcerptSource(view: ExcerptView): void {
  openSave(view.excerpt.source);
}
