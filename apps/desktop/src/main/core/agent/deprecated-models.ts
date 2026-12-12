import type { ProviderModel } from "../../../shared/provider-models";
import deprecatedIds from "./deprecated-models.json";
import type { AgentProviderId } from "./keys";

/** Each provider's name on models.dev, where it lists that provider's models. */
const MODELS_DEV: Record<AgentProviderId, string | undefined> = {
  codex: "openai",
  "claude-code": "anthropic",
  anthropic: "anthropic",
  openai: "openai",
  gemini: "google",
  xai: "xai",
  azure: "azure",
  mistral: "mistral",
  groq: "groq",
  cohere: "cohere",
  togetherai: "togetherai",
  fireworks: "fireworks-ai",
  deepinfra: "deepinfra",
  cerebras: "cerebras",
  perplexity: "perplexity",
  baseten: "baseten",
  deepseek: "deepseek",
  "opencode-go": "opencode-go",
  openrouter: "openrouter",
  apple: undefined,
  ollama: undefined,
  lmstudio: undefined,
};

/** Models models.dev says the provider no longer serves, refreshed with `pnpm models:snapshot`. */
const DEPRECATED: Record<string, Array<string> | undefined> = deprecatedIds;

export function markDeprecated(
  provider: AgentProviderId,
  models: Array<ProviderModel>,
): Array<ProviderModel> {
  const listed = MODELS_DEV[provider];
  const ids = new Set(listed ? DEPRECATED[listed] : []);
  if (!ids.size) return models;
  return models.map((model) =>
    ids.has(model.id) ? { ...model, deprecated: true } : model,
  );
}
