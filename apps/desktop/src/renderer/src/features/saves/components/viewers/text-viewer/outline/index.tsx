import { Button } from "@pond/ui";
import { useEffect, useState } from "react";
import type { RefObject } from "react";
import styles from "./styles.module.css";

interface OutlineEntry {
  key: string;
  level: number;
  text: string;
  element: HTMLElement;
}

const HEADINGS = "h1, h2, h3, h4";

function readOutline(root: HTMLElement | null): Array<OutlineEntry> {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(HEADINGS)].flatMap(
    (element) => {
      const text = element.textContent?.trim() ?? "";
      if (!text) return [];
      /** Lexical keys each block's element, so the key follows the heading as text moves. */
      const key = element.dataset.lexicalKey ?? `${element.offsetTop}:${text}`;
      return [{ key, level: Number(element.tagName.slice(1)), text, element }];
    },
  );
}

/** The headings of the Note, live as it is written; picking one scrolls to it. */
export function NoteOutline({
  bodyRef,
  scrollerRef,
  revision,
}: {
  bodyRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  /** Changes whenever the text does, so the outline is read again. */
  revision: string;
}) {
  const [entries, setEntries] = useState<Array<OutlineEntry>>([]);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    setEntries(readOutline(bodyRef.current));
  }, [bodyRef, revision]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = () => {
      const top = scroller.getBoundingClientRect().top + 96;
      let current = -1;
      entries.forEach((entry, index) => {
        if (entry.element.getBoundingClientRect().top <= top) current = index;
      });
      setActive(current);
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    return () => scroller.removeEventListener("scroll", update);
  }, [entries, scrollerRef]);

  const minLevel = Math.min(...entries.map((entry) => entry.level));

  return (
    <nav className={styles.outline} aria-label="Outline" data-print-hidden="">
      {entries.length === 0 ? (
        <p className={styles.empty}>Headings appear here.</p>
      ) : (
        <ul className={styles.list}>
          {entries.map((entry, index) => (
            <li key={entry.key}>
              <Button
                variant="bare"
                className={styles.entry}
                data-level={entry.level - minLevel}
                aria-current={index === active ? "location" : undefined}
                onClick={() => {
                  const reduce =
                    document.documentElement.dataset.reduceMotion !== undefined;
                  entry.element.scrollIntoView({
                    block: "start",
                    behavior: reduce ? "auto" : "smooth",
                  });
                }}
              >
                {entry.text}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
