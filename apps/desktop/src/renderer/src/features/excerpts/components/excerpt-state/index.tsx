import type { ExcerptState } from "@shared/excerpt-contracts";
import { excerptStateLabel } from "../../lib/state-copy";
import styles from "./styles.module.css";

/** A small badge for an Excerpt whose source changed, went to the Trash or is gone. */
export function ExcerptStateBadge({ state }: { state: ExcerptState }) {
  const label = excerptStateLabel(state);
  if (!label) return null;
  return (
    <span className={styles.badge} data-state={state}>
      {label}
    </span>
  );
}
