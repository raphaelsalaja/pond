import { messages } from "@shared/i18n";
import { createElement } from "react";
import type { ReactNode } from "react";
import { BrandTile } from "../components/sync-monitor-source-tile";
import { getSourceDefForIdentity } from "./registry";

const t = messages("sources");

export interface SourceIdentityView {
  /** The identity Saves are filtered by, such as `instagram.com`. */
  value: string;
  /** The service name, or the domain when Pond doesn't know the service. */
  label: string;
  icon?: ReactNode;
}

/** Names a source identity the way the Library filter lists it. */
export function describeSourceIdentity(identity: string): SourceIdentityView {
  const source = getSourceDefForIdentity(identity);
  return {
    value: identity,
    label:
      source?.source === "local"
        ? t("localFilesLabel")
        : (source?.label ?? identity),
    icon: source
      ? createElement(BrandTile, {
          source: source.source,
          size: 16,
          rounding: "full",
        })
      : undefined,
  };
}

/** Source choices for a rule: the Library filter's names, with the domain shown beside a known service. */
export function sourceRuleChoices(identities: ReadonlyArray<string>): Array<{
  value: string;
  label: string;
  detail?: string;
  icon?: ReactNode;
}> {
  return identities.map((identity) => {
    const view = describeSourceIdentity(identity);
    return view.label === identity || identity === "local"
      ? view
      : { ...view, detail: identity };
  });
}
