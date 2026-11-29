import type { Release } from "@/lib/release";
import { CLOSING } from "../../content/home";
import { GetActions } from "../get-pond";
import styles from "./styles.module.css";

/**
 * The last word before the footer, as MindCloud closes theirs, without the card: the
 * promise and its quieter second line on the left with Download and GitHub under them, and on the
 * right Pond's mark as a Hairline figure: a slab whose well of Saves rises
 * under the pointer.
 */
export function Closing({ release }: { release: Release | null }) {
  return (
    <section
      className={`${styles.section} ruled`}
      aria-labelledby="closing-title"
    >
      <div className={styles.card}>
        <div className={styles.intro}>
          <h2 className={styles.title} id="closing-title">
            {CLOSING.title}
            <br />
            <span className={styles.soft}>{CLOSING.line}</span>
          </h2>
          <GetActions release={release} downloadFirst />
        </div>
        <div className={styles.art} aria-hidden>
          <iframe
            className={styles.figure}
            src="/hairline/pond.html"
            title="Pond"
            loading="lazy"
            tabIndex={-1}
          />
        </div>
      </div>
    </section>
  );
}
