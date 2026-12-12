import { ASSISTANT_MODELS } from "@shared/assistant";
import type { AssistantProvider } from "@shared/assistant";
import type { ProviderModelsResult } from "@shared/provider-models";
import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { keyRowsSchema } from "../types";

const SAVED_KEY = "pond:provider-models:";
const SavedSchema = z.object({
  models: z.array(z.looseObject({ id: z.string(), name: z.string() })),
});

/** The list this provider last gave, kept on disk so it shows before the provider answers again. */
function savedModels(
  provider: AssistantProvider,
): ProviderModelsResult | undefined {
  try {
    const raw = localStorage.getItem(SAVED_KEY + provider);
    if (!raw) return undefined;
    return { ok: true, models: SavedSchema.parse(JSON.parse(raw)).models };
  } catch {
    return undefined;
  }
}

function saveModels(provider: AssistantProvider, result: ProviderModelsResult) {
  if (!result.ok || !result.models.length) return;
  try {
    localStorage.setItem(
      SAVED_KEY + provider,
      JSON.stringify({ models: result.models }),
    );
  } catch {
    /** Storage can be full or blocked; the list then loads from the provider each time. */
  }
}

export const connectionsQuery = {
  queryKey: ["agent-provider-connections"],
  queryFn: async () =>
    keyRowsSchema.parse(await window.pond.query("agent.keys", {})),
  staleTime: 15 * 60_000,
  gcTime: Infinity,
  refetchOnWindowFocus: false,
  retry: false,
};

/** Starts from the saved list and asks the provider again behind it. */
export function providerModelsQuery(provider: AssistantProvider) {
  return {
    queryKey: ["all-provider-models", provider],
    queryFn: async () => {
      const result = await window.pond.query("agent.listModels", { provider });
      saveModels(provider, result);
      return result;
    },
    initialData: () => savedModels(provider),
    /** Saved lists count as stale, so opening one always refreshes it. */
    initialDataUpdatedAt: 0,
    staleTime: 15 * 60_000,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  };
}

/** Loads every connected provider's models when Settings opens, before Edit Models is clicked. */
export async function prefetchProviderModels(client: QueryClient) {
  const rows = await client.fetchQuery(connectionsQuery).catch(() => []);
  const connected = ASSISTANT_MODELS.filter((entry) =>
    rows.some((row) => row.provider === entry.id && row.hasKey && row.enabled),
  );
  await Promise.all(
    connected.map((entry) =>
      client.prefetchQuery(providerModelsQuery(entry.id)),
    ),
  );
}
