import { useEffect, useRef } from "react";
import { CARD, CELL } from "@/features/explore/lib/cards";
import type { GatheredBlock } from "@/features/explore/lib/lenses";
import type { ExploreScene } from "@/features/explore/lib/scene";
import styles from "./styles.module.css";

/** Narrower than this on screen, a group's heading would cover its neighbours', so it hides until the map zooms in. */
const MIN_WIDTH = 56;

/**
 * The heading over each gathered group: its name and how many Saves it holds. Headings follow the camera every frame,
 * written straight to their style, so panning never re-renders React.
 */
export function LensLabels({
  blocks,
  scene,
}: {
  blocks: ReadonlyArray<GatheredBlock>;
  /** The live scene; read every frame, since a refresh can replace it. */
  scene: () => Pick<ExploreScene, "camera"> | null;
}) {
  const labelsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const place = () => {
      const shown = scene();
      const host = labelsRef.current;
      if (shown && host) {
        const { x, y, zoom } = shown.camera;
        const width = host.clientWidth;
        const height = host.clientHeight;
        const headings = host.querySelectorAll<HTMLElement>(":scope > div");
        for (const [i, block] of blocks.entries()) {
          const element = headings[i];
          if (!element) continue;
          const left = (block.col * CELL - CARD / 2 - x) * zoom + width / 2;
          const top = (block.row * CELL - CARD / 2 - y) * zoom + height / 2;
          const span = (block.cols * CELL - (CELL - CARD)) * zoom;
          element.style.transform = `translate(${left}px, ${top}px) translateY(-100%)`;
          element.style.maxWidth = `${span}px`;
          element.hidden = span < MIN_WIDTH;
        }
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [blocks, scene]);

  return (
    <div ref={labelsRef} className={styles.labels} aria-hidden>
      {blocks.map((block) => (
        <div
          key={`${block.label}-${block.col}-${block.row}`}
          className={styles.label}
        >
          <span className={styles.name}>{block.label}</span>
          <span className={styles.count}>{block.count.toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}
