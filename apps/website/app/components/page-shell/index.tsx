import type { ReactNode } from "react";
import { getLatestRelease } from "@/lib/release";
import { Footer } from "../footer";
import { SiteNav } from "../site-nav";
import styles from "./styles.module.css";

/** Every page past the homepage: the site's nav, the page, and the footer. */
export async function PageShell({ children }: { children: ReactNode }) {
  const release = await getLatestRelease();
  return (
    <>
      <SiteNav release={release} />
      <div className="framed">
        <main id="content" className={styles.page}>
          {children}
        </main>
        <Footer />
      </div>
    </>
  );
}

/** A page's own header: a small label, the title, and the line under it. */
export function PageHeader({
  label,
  title,
  line,
}: {
  label?: string;
  title: string;
  line?: string;
}) {
  return (
    <header className={styles.header}>
      {label ? <span className={styles.label}>{label}</span> : null}
      <h1 className={styles.title}>{title}</h1>
      {line ? <p className={styles.line}>{line}</p> : null}
    </header>
  );
}
