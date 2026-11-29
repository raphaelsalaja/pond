import { PageHeader, PageShell } from "./components/page-shell";
import { LINKS } from "./content/home";
import styles from "./not-found.module.css";

/** A page that isn't here: say so, and point at the places people usually mean. */
export default function NotFound() {
  return (
    <PageShell>
      <PageHeader
        label="404"
        title="That page isn’t here."
        line="Head back home, or find the project on GitHub."
      />
      <nav className={styles.links} aria-label="Places to look">
        <a href="/">Home</a>
        <a href={LINKS.repo}>GitHub</a>
      </nav>
    </PageShell>
  );
}
