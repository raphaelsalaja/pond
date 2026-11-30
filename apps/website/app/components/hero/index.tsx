import { IconChevronRight } from "@pond/icons";
import type { Release } from "@/lib/release";
import { HERO, LINKS } from "../../content/home";
import { GetActions } from "../get-pond";
import { WindowStack } from "./stack";
import { Words } from "./words";
import styles from "./styles.module.css";

/**
 * The latest version, the title, line and downloads, centred as MindCloud sets theirs, the
 * title in one colour over its two lines. The app's windows sit right under them, stacked.
 */
export function Hero({ release }: { release: Release | null }) {
  const copy = HERO;
  const [first = "", second = ""] = copy.title;
  return (
    <header className={styles.hero}>
      <div className={styles.band}>
        <div className={styles.intro}>
          {release && (
            <a
              className={styles.update}
              href={`${LINKS.releases}/tag/${release.tag}`}
            >
              <span className={styles.version}>{release.tag}</span>
              See what’s new
              <IconChevronRight size={14} aria-hidden />
            </a>
          )}
          <h1 className={styles.title}>
            <Words text={first} />
            <br />
            <Words text={second} from={first.split(" ").length} />
          </h1>
          <p className={styles.line}>{copy.line}</p>
          <div className={styles.downloads}>
            <GetActions release={release} downloadFirst source={false} coffee />
          </div>
        </div>
      </div>
      <div className={styles.shot}>
        <WindowStack />
      </div>
    </header>
  );
}
