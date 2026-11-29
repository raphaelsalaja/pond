import styles from "./styles.module.css";

/**
 * A section's heading, centred: a small quiet label as Profound sets theirs, then the claim.
 */
export function SectionHeading({
  id,
  label,
  lead,
}: {
  id: string;
  label: string;
  lead: string;
}) {
  return (
    <header className={styles.heading}>
      <span className={styles.label}>{label}</span>
      <h2 className={styles.lead} id={id}>
        {lead}
      </h2>
    </header>
  );
}
