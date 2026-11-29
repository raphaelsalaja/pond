import type { Merge, RepoStats } from "@/lib/repo";
import { COMMUNITY, LINKS } from "../../content/home";
import { Cta } from "../cta";
import { Field } from "./field";
import styles from "./styles.module.css";

const number = new Intl.NumberFormat("en-US");

/**
 * Joining in, as one full-width card on the page's grid. As
 * MindCloud lays out its numbers: the claim and two buttons on the left, a field of the latest
 * merged pull requests on the right with one lit, and the repository's figures across the
 * bottom under a dashed line.
 */
export function Community({
  stats,
  merges,
}: {
  stats: RepoStats;
  merges: Array<Merge>;
}) {
  const figures = [
    { label: COMMUNITY.stats.stars, value: number.format(stats.stars) },
    {
      label: COMMUNITY.stats.contributors,
      value: number.format(stats.contributors),
    },
    { label: COMMUNITY.stats.releases, value: number.format(stats.releases) },
    COMMUNITY.stats.price,
  ];
  return (
    <section
      className={`${styles.section} ruled`}
      aria-labelledby="community-title"
    >
      <div className={styles.card}>
        <div className={styles.top}>
          <div className={styles.intro}>
            <h2 className={styles.title} id="community-title">
              {COMMUNITY.title[0]}
              <br />
              {COMMUNITY.title[1]}
            </h2>
            <p className={styles.line}>{COMMUNITY.line}</p>
            <div className={styles.actions}>
              <Cta href={LINKS.coffee} size="sm" shortcut="c">
                {COMMUNITY.coffee}
              </Cta>
              <Cta href={LINKS.repo} variant="outline" size="sm" shortcut="g">
                {COMMUNITY.star}
              </Cta>
            </div>
          </div>
          <Field merges={merges} />
        </div>
        <div className={styles.figures}>
          <dl className={styles.stats}>
            {figures.map((figure) => (
              <div key={figure.label} className={styles.stat}>
                <dt className={styles.label}>{figure.label}</dt>
                <dd className={styles.value}>{figure.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
