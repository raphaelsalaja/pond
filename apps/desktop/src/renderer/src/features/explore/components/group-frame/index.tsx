import { useEffect, useRef } from "react";
import { zoomsIn } from "@/features/explore/lib/groups";
import type { ExploreScene } from "@/features/explore/lib/scene";
import styles from "./styles.module.css";

/**
 * The frame round the group under the pointer in Many Groups, and its name, size and "Click to Zoom" while a click
 * would zoom in to it. It follows the camera every frame, written straight to its style, so panning never re-renders
 * React.
 */
export function GroupFrame({
  groups,
  scene,
}: {
  groups: ReadonlyArray<{ label: string; count: number }>;
  /** The live scene; read every frame, since a refresh can replace it. */
  scene: () => Pick<ExploreScene, "hoveredGroup" | "groupRect"> | null;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const countRef = useRef<HTMLSpanElement>(null);
  const hintRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let frame = 0;
    let shownGroup = -2;
    const place = () => {
      const shown = scene();
      const element = frameRef.current;
      if (shown && element?.parentElement) {
        const group = shown.hoveredGroup();
        const rect = group >= 0 ? shown.groupRect(group) : null;
        const entry = groups[group];
        if (rect && entry) {
          element.dataset.open = "";
          element.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
          element.style.width = `${rect.width}px`;
          element.style.height = `${rect.height}px`;
          const host = element.parentElement;
          const hint = hintRef.current;
          if (hint) {
            hint.hidden = !zoomsIn(rect, host.clientWidth, host.clientHeight);
          }
          if (group !== shownGroup) {
            if (nameRef.current) nameRef.current.textContent = entry.label;
            if (countRef.current) {
              countRef.current.textContent = entry.count.toLocaleString();
            }
          }
        } else {
          delete element.dataset.open;
        }
        shownGroup = rect ? group : -1;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [groups, scene]);

  return (
    <div ref={frameRef} className={styles.frame} aria-hidden>
      <div className={styles.pill}>
        <span ref={nameRef} className={styles.name} />
        <span ref={countRef} className={styles.count} />
        <span ref={hintRef} className={styles.hint} hidden>
          Click to Zoom
        </span>
      </div>
    </div>
  );
}
