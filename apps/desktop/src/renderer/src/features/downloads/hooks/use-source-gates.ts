import type { Source } from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import { QueueSourceGateSchema } from "@shared/queue-contracts";
import type { QueueSourceGate } from "@shared/queue-contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { z } from "zod";
import { statusFeed } from "@/features/downloads/lib/status-feed";

const SourceGatesSchema = z.array(QueueSourceGateSchema);
const SOURCE_GATES_KEY = ["queue.sourceGates"];
const NO_SOURCES: ReadonlyArray<Source> = [];

export function useSourceGates(enabled = true) {
  return useQuery({
    enabled,
    queryKey: SOURCE_GATES_KEY,
    queryFn: async () =>
      SourceGatesSchema.parse(await window.pond.query("queue.sourceGates", {})),
    refetchInterval: 10_000,
  });
}

/** A pause the user chose, unlike one a rate limit or a sign-in stop imposed. */
export function isSourcePaused(
  gate: QueueSourceGate | null | undefined,
): boolean {
  return gate?.state === "paused" && gate.reason === "manual";
}

export interface SourcePause {
  /** Read when a menu opens, so rows don't each subscribe to the gates. */
  paused: () => ReadonlyArray<Source>;
  set: (source: Source, paused: boolean) => Promise<void>;
}

function sourcePause(qc: QueryClient): SourcePause {
  return {
    paused: () =>
      qc
        .getQueryData<Array<QueueSourceGate>>(SOURCE_GATES_KEY)
        ?.flatMap((gate) => (isSourcePaused(gate) ? [gate.source] : [])) ??
      NO_SOURCES,
    set: async (source, paused) => {
      try {
        await window.pond.query(
          paused ? "queue.source.pause" : "queue.source.resume",
          { source },
        );
      } catch {
        const label = sourceLabel(source);
        statusFeed.error(
          paused ? `Pause ${label}` : `Resume ${label}`,
          `Couldn't ${paused ? "pause" : "resume"} ${label}. Try again.`,
        );
      }
      await qc.invalidateQueries({ queryKey: SOURCE_GATES_KEY });
    },
  };
}

/** Holds one source's downloads back, so the others go first. */
export function useSourcePause(): SourcePause {
  const qc = useQueryClient();
  return useMemo(() => sourcePause(qc), [qc]);
}
