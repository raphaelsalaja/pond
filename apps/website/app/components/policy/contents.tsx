"use client";

import { useEffect, useState } from "react";
import styles from "./styles.module.css";

interface Entry {
  id: string;
  text: string;
}

/** The page's sections, read from its headings once it renders, as links down the side. */
export function Contents() {
  const [entries, setEntries] = useState<Array<Entry>>([]);
  useEffect(() => {
    const headings =
      document.querySelectorAll<HTMLHeadingElement>("article h2[id]");
    const found = [...headings].map((heading) => ({
      id: heading.id,
      text: heading.textContent ?? "",
    }));
    const timer = window.setTimeout(() => setEntries(found), 0);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <aside className={styles.contents} aria-label="On this page">
      <div className={styles.contentsInner}>
        <span className={styles.contentsTitle}>On this page</span>
        <ul className={styles.contentsList}>
          {entries.map((entry) => (
            <li key={entry.id}>
              <a className={styles.contentsLink} href={`#${entry.id}`}>
                {entry.text}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
