import { SOURCES } from "../../content/home";
import { Pile } from "./pile";
import { SITES } from "./sites";
import styles from "./styles.module.css";

/**
 * Sources, in two halves: the heading on the left and a pile of every Site's icon on the right,
 * which you can rearrange.
 */
export function Sources() {
  return (
    <section
      className={`${styles.section} ruled`}
      aria-labelledby="sources-title"
    >
      <div className={styles.top}>
        <header className={styles.header}>
          <h2 className={styles.title} id="sources-title">
            {SOURCES.title}
          </h2>
          <p className={styles.line}>{SOURCES.body}</p>
          <p className={styles.hidden}>
            {SITES.map((site) => site.name).join(", ")}
          </p>
        </header>
        <Pile />
      </div>
    </section>
  );
}
