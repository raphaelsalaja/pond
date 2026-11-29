import { NavBar } from "@pond/ui/nav-bar";
import type { Release } from "@/lib/release";
import { GetActions } from "../get-pond";
import { Shortcuts } from "./shortcuts";
import styles from "./styles.module.css";

/** The site's name on the left, with GitHub and Download on the right, on the page's grid. */
export function SiteNav({ release }: { release: Release | null }) {
  return (
    <div className={styles.dock}>
      <span className={styles.corner} data-side="left" aria-hidden />
      <span className={styles.corner} data-side="right" aria-hidden />
      <NavBar.Root aria-label="Main" className={styles.root}>
        <NavBar.Brand href="/">
          <img
            className={styles.wordmark}
            src="/brand/pond-wordmark.svg"
            alt="Pond"
          />
        </NavBar.Brand>
        <NavBar.Actions>
          <GetActions release={release} />
        </NavBar.Actions>
      </NavBar.Root>
      <Shortcuts />
    </div>
  );
}
