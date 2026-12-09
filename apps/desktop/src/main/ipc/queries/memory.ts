import { z } from "zod";
import { MemoryCorrectionSchema } from "../../core/memory/corrections";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

export const memoryQueries = {
  "memory.view": query(z.object({}), async () => {
    const { activeMemoryView } =
      await import("../../core/memory/active-memory");
    return activeMemoryView();
  }),
  "memory.correct": query(MemoryCorrectionSchema, async (correction) => {
    const { correctActiveMemory } =
      await import("../../core/memory/active-memory");
    return correctActiveMemory(correction);
  }),
} satisfies QueryHandlerMap;
