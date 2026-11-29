"use client";

import { useEffect, useRef, useState } from "react";
import type { Merge } from "@/lib/repo";
import styles from "./styles.module.css";

/** The world of cards: uneven rows of merges, wider and taller than the view. */
const ROWS = 7;
const PER_ROW = 6;
const HEIGHT = 60;
const GAP = 16;

/** How far in each row starts, so the rows never line up. */
const OFFSETS = [60, 0, 132, 28, 96, 8, 120];

/** Each card's width, fixed per slot so the server and client agree. */
function widthOf(row: number, column: number): number {
  return 296 + ((row * 7 + column * 13) % 5) * 18;
}

/** The cards the view pans to in turn, as row and column, all well inside the world. */
const STOPS: Array<[number, number]> = [
  [3, 2],
  [2, 3],
  [4, 2],
  [3, 3],
  [2, 2],
  [4, 3],
];

/** How long the view rests on a card before it moves on. */
const DWELL = 3200;

/** A card's centre in the world, worked out from the widths so nothing is measured. */
function centre(row: number, column: number) {
  let x = OFFSETS[row] ?? 0;
  for (let before = 0; before < column; before += 1) {
    x += widthOf(row, before) + GAP;
  }
  return {
    x: x + widthOf(row, column) / 2,
    y: row * (HEIGHT + GAP) + HEIGHT / 2,
  };
}

/**
 * The latest merged pull requests, as MindCloud shows its workflow runs: a field of cards larger
 * than its view that pans from one to the next, lighting each as it arrives. It moves only while
 * on screen, and with reduced motion it stays on the first card.
 */
export function Field({ merges }: { merges: Array<Merge> }) {
  const view = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState(0);

  useEffect(() => {
    const root = view.current;
    if (!root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearInterval(timer);
      timer = 0;
      if (entry?.isIntersecting) {
        timer = window.setInterval(
          () => setStop((current) => (current + 1) % STOPS.length),
          DWELL,
        );
      }
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, []);

  const [litRow, litColumn] = STOPS[stop] ?? [0, 0];
  const focus = centre(litRow, litColumn);

  return (
    <div ref={view} className={styles.field} aria-hidden>
      <div
        className={styles.world}
        style={{ transform: `translate(${-focus.x}px, ${-focus.y}px)` }}
      >
        {Array.from({ length: ROWS }, (_, row) => (
          <div
            key={`row-${row}`}
            className={styles.row}
            style={{ paddingLeft: OFFSETS[row] }}
          >
            {Array.from({ length: PER_ROW }, (_, column) => {
              const merge = merges[(row * PER_ROW + column) % merges.length];
              if (!merge) return null;
              return (
                <div
                  key={`card-${row}-${column}`}
                  className={styles.merge}
                  style={{ width: widthOf(row, column) }}
                  data-lit={
                    (row === litRow && column === litColumn) || undefined
                  }
                >
                  <img
                    className={styles.avatar}
                    src={`https://github.com/${merge.author}.png?size=48`}
                    alt=""
                    width={24}
                    height={24}
                    loading="lazy"
                  />
                  <span className={styles.what}>{merge.title}</span>
                  <span className={styles.when}>{merge.ago ?? "Merged"}</span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
