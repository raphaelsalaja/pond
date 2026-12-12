import type { AssistantProvider } from "@shared/assistant";
import type { ProviderModel } from "@shared/provider-models";

export type CatalogModel = ProviderModel & {
  provider: AssistantProvider;
  providerName: string;
};
