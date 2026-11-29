import type { ReactNode } from "react";
import styles from "./styles.module.css";

/** One cell: a small piece of Pond's UI, then its name and one sentence, flush left under it. */
export function Tile({
  art,
  label,
  body,
}: {
  art: ReactNode;
  label: string;
  body: string;
}) {
  return (
    <li className={styles.tile}>
      <div className={styles.art} aria-hidden>
        {art}
      </div>
      <h3 className={styles.label}>{label}</h3>
      <p className={styles.body}>{body}</p>
    </li>
  );
}

/** Two cells across, split by hairlines that fade at their ends; one column on a phone. */
export function Tiles({ children }: { children: ReactNode }) {
  return <ul className={styles.grid}>{children}</ul>;
}
