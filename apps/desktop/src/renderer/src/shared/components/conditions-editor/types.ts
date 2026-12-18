import type { FieldId } from "@pond/schema/filters/types";
import type { ReactNode } from "react";

export interface RuleChoice {
  value: string;
  label: string;
  /** Parent folder or tag group, shown the same way as the other choice lists. */
  crumb?: string;
  /** Quieter text after the label, like the domain behind a source name. */
  detail?: string;
  icon?: ReactNode;
}

export interface RuleChoices {
  folders: ReadonlyArray<RuleChoice>;
  tags: ReadonlyArray<RuleChoice>;
  /** Source identities present in the Library, as the Library filter lists them. */
  sources: ReadonlyArray<RuleChoice>;
}

export interface ConditionOptions {
  fields?: ReadonlyArray<FieldId>;
  /** Singular noun for one condition in labels, like "Rule" or "Condition". */
  noun?: string;
}
