"use client";

import Image from "next/image";
import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { PAGE_IMAGES } from "../../content/scenes";
import { AskDemo } from "./ask";
import styles from "./styles.module.css";

/** How long the front window rests before the next one comes forward. */
const DWELL_MS = 3600;
/** How long a move takes; it matches the layers' transition in the styles. */
const MOVE_MS = 900;
const COUNT = PAGE_IMAGES.length;

interface DepthVars extends CSSProperties {
  "--depth": number;
}

/** A window's place in the stack: 0 in front, then 1, 2… behind it, and -1 while it leaves. */
function depthVars(depth: number): DepthVars {
  return { "--depth": depth };
}

/**
 * The app's pages as a stack of windows receding into depth, as Time Machine shows its backups:
 * the front window steps forward and fades away, the rest move up one place, and the one that
 * left rejoins at the back unseen. It only moves while on screen, and with reduced motion it
 * stays on the Library.
 */
export function WindowStack() {
  const root = useRef<HTMLDivElement>(null);
  const [front, setFront] = useState(0);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [snapping, setSnapping] = useState<number | null>(null);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let interval = 0;
    const timers: Array<number> = [];
    const later = (ms: number, run: () => void) => {
      timers.push(window.setTimeout(run, ms));
    };
    const advance = () => {
      setFront((current) => {
        setLeaving(current);
        /* Once it has faded, the window that left goes to the back without a transition. */
        later(MOVE_MS, () => {
          setLeaving(null);
          setSnapping(current);
          later(50, () => setSnapping(null));
        });
        return (current + 1) % COUNT;
      });
    };
    const observer = new IntersectionObserver(([entry]) => {
      window.clearInterval(interval);
      if (entry?.isIntersecting)
        interval = window.setInterval(advance, DWELL_MS);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      window.clearInterval(interval);
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, []);

  return (
    <div ref={root} className={styles.stack}>
      {PAGE_IMAGES.map((page, index) => {
        const depth = index === leaving ? -1 : (index - front + COUNT) % COUNT;
        return (
          <div
            key={page.id}
            className={styles.window}
            data-depth={depth}
            data-snap={index === snapping || undefined}
            aria-hidden={depth !== 0 || undefined}
            style={depthVars(depth)}
          >
            <div className={styles.stage}>
              <Image
                className={styles.capture}
                src={page.src}
                alt={page.alt}
                sizes="(max-width: 960px) 801px, 1424px"
                quality={90}
                priority={index === 0}
                draggable={false}
              />
              {page.id === "library" && <AskDemo />}
            </div>
          </div>
        );
      })}
    </div>
  );
}
