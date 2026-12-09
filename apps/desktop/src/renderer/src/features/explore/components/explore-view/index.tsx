import type { ExploreLayout } from "@shared/explore-layout";
import { useEffect, useRef, useState } from "react";
import { createExploreScene } from "@/features/explore/lib/scene";
import type { ExploreScene } from "@/features/explore/lib/scene";
import { useLibrarySaveRadius } from "@/features/library/view-state";
import styles from "./styles.module.css";

declare global {
  interface Window {
    /** The mounted Explore scene, for the benchmark and proof scripts that drive its camera. */
    pondExplore?: ExploreScene;
  }
}

const MAX_ZOOM = 4;

/** Any CSS colour as 0–255 RGB, read back through a 1 px canvas so tokens in any colour space work. */
/**
 * The placeholder for cards with no colour yet: the Library's card surface as the page shows it. Surface tokens are
 * translucent, so they're painted over the opaque background first, or their alpha would be dropped and read as black.
 */
function placeholderColor(element: Element): [number, number, number] {
  const style = getComputedStyle(element);
  const probe = new OffscreenCanvas(1, 1).getContext("2d", {
    willReadFrequently: true,
  });
  if (!probe) return [238, 238, 238];
  for (const token of ["--ds-background-primary", "--ds-surface-secondary"]) {
    const value = style.getPropertyValue(token).trim();
    if (!value) continue;
    probe.fillStyle = value;
    probe.fillRect(0, 0, 1, 1);
  }
  const [r = 238, g = 238, b = 238] = probe.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

/**
 * The Explore map for the whole Library, or one Folder and its subfolders. Scroll pans and pinch zooms; inertia, focus
 * and the way in from the Library come with #1097.
 */
export function ExploreView({ folderId }: { folderId?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const radius = useLibrarySaveRadius();
  const [cards, setCards] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: ExploreScene | null = null;
    let detach = () => {};
    let current = true;

    function start(target: HTMLCanvasElement, layout: ExploreLayout): void {
      const created = createExploreScene(target, layout, {
        placeholder: placeholderColor(target),
        radius,
      });
      scene = created;
      const fit = () =>
        created.resize(
          target.clientWidth,
          target.clientHeight,
          devicePixelRatio,
        );
      const observer = new ResizeObserver(fit);
      observer.observe(target);
      fit();
      created.setCamera(created.fit());
      const onWheel = (event: WheelEvent) => {
        event.preventDefault();
        const { x, y, zoom } = created.camera;
        if (event.ctrlKey || event.metaKey) {
          const bounds = target.getBoundingClientRect();
          const px = event.clientX - bounds.left - bounds.width / 2;
          const py = event.clientY - bounds.top - bounds.height / 2;
          const next = Math.min(
            MAX_ZOOM,
            Math.max(
              created.fit().zoom / 2,
              zoom * Math.exp(-event.deltaY * 0.01),
            ),
          );
          /** Zoom about the pointer: the world point under it stays under it. */
          created.setCamera({
            x: x + px / zoom - px / next,
            y: y + py / zoom - py / next,
            zoom: next,
          });
        } else {
          created.setCamera({
            x: x + event.deltaX / zoom,
            y: y + event.deltaY / zoom,
            zoom,
          });
        }
      };
      target.addEventListener("wheel", onWheel, { passive: false });
      window.pondExplore = created;
      detach = () => {
        target.removeEventListener("wheel", onWheel);
        observer.disconnect();
      };
    }

    window.pond
      .query("explore.layout", folderId ? { folderId } : {})
      .then((layout) => {
        if (!current) return;
        start(canvas, layout);
        setCards(layout.ids.length);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
      detach();
      if (scene && window.pondExplore === scene) window.pondExplore = undefined;
      scene?.destroy();
    };
  }, [folderId, radius]);

  return (
    <div className={styles.explore}>
      {failed ? (
        <p className={styles.message}>Explore couldn’t draw this map.</p>
      ) : (
        <canvas
          ref={canvasRef}
          className={styles.canvas}
          data-explore-canvas=""
          data-explore-ready={cards === null ? undefined : ""}
          aria-label={
            cards === null
              ? "Explore map"
              : `Explore map of ${cards.toLocaleString()} Saves`
          }
          role="img"
        />
      )}
    </div>
  );
}
