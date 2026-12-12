import type { ExploreLayout } from "@shared/explore-layout";

/**
 * The last settled map per scope, kept across openings so a warm Explore draws at once instead of painting an empty
 * shell while the layout query answers. Layouts are treated as immutable: the scene copies what it needs when it is
 * created and nothing writes back. A cached map can be stale — Saves may have come or gone while Explore was closed —
 * so the opening always asks main again and reconciles when the answer lands.
 */
export function createLayoutCache(capacity = 8) {
  const cache = new Map<string, ExploreLayout>();
  return {
    /** The scope's last settled map this session, or undefined when Explore hasn't drawn one yet. */
    read(scope: string): ExploreLayout | undefined {
      return cache.get(scope);
    },
    /**
     * Remembers a settled map for the next opening. Stand-in spirals and maps whose arrivals are still being placed
     * aren't kept: they're provisional, and the settled map before them is the better opening.
     */
    write(layout: ExploreLayout): void {
      if (layout.arranging || layout.placing) return;
      cache.delete(layout.scope);
      cache.set(layout.scope, layout);
      while (cache.size > capacity) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    },
  };
}

/** The session's shared cache: one Library and a few folders is the working set, each map a few hundred KB. */
export const layoutCache = createLayoutCache();
