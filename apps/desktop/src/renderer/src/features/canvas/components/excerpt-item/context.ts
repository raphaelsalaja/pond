import type { ExcerptView } from "@shared/excerpt-contracts";
import { createContext, useContext } from "react";
import type { ExcerptMap } from "@/features/excerpts";

/** The Excerpts on a board, read together so each card needn't ask on its own. */
export const BoardExcerptsContext = createContext<ExcerptMap>({
  byId: new Map(),
  ready: false,
});

/** One Excerpt on the board, and whether the board has read its Excerpts yet. */
export interface BoardExcerpt {
  view: ExcerptView | null;
  ready: boolean;
}

export function useBoardExcerpt(id: string): BoardExcerpt {
  const { byId, ready } = useContext(BoardExcerptsContext);
  return { view: byId.get(id) ?? null, ready };
}
