import { Button, Settings } from "@pond/ui";
import { useReducedMotion } from "motion/react";
import { formatBytes } from "@/shared/lib/format";
import { sectionForCategory } from "../lib/sections";
import { storageSegments } from "./storage-segments";
import type { Breakdown, StorageSegment } from "./storage-segments";
import styles from "./styles.module.css";

function Entry({ segment }: { segment: StorageSegment }) {
  return (
    <>
      <span className={styles.swatch} data-category={segment.key} />
      <span className={styles.label}>{segment.label}</span>
      <span className={styles.size}>{formatBytes(segment.bytes)}</span>
      <span className={styles.percent}>
        {segment.percent < 1 ? "<1" : Math.round(segment.percent)}%
      </span>
    </>
  );
}

export function StorageBreakdown({ breakdown }: { breakdown: Breakdown }) {
  const reduceMotion = useReducedMotion();
  /** Largest first, and only what takes space, so the bar and the list read in the same order. */
  const segments = storageSegments(breakdown)
    .filter((segment) => segment.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  if (!segments.length) return null;

  /** Focus follows the scroll, so keyboard and screen reader users land on the list they picked. */
  function reveal(id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({
      block: "start",
      behavior: reduceMotion ? "auto" : "smooth",
    });
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }

  return (
    <Settings.Item>
      <div className={styles.breakdown}>
        <div className={styles.bar} aria-hidden>
          {segments.map((segment) => (
            <span
              key={segment.key}
              className={styles.segment}
              data-category={segment.key}
              style={{ flexGrow: segment.percent }}
            />
          ))}
        </div>
        <ul className={styles.legend} aria-label="Library Storage by Category">
          {segments.map((segment) => {
            const target = sectionForCategory(segment.key);
            return (
              <li key={segment.key} className={styles.entry}>
                {target ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    rounding="rounded"
                    width="full"
                    className={styles.link}
                    onClick={() => reveal(target)}
                  >
                    <Entry segment={segment} />
                  </Button>
                ) : (
                  <span className={styles.static}>
                    <Entry segment={segment} />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Settings.Item>
  );
}
