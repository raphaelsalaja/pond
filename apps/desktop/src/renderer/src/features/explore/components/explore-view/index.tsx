import { Loader } from "@pond/ui";
import type { ExploreLayout } from "@shared/explore-layout";
import { useCallback, useEffect, useRef, useState } from "react";
import { FocusCard } from "@/features/explore/components/focus-card";
import { attachControls } from "@/features/explore/lib/controls";
import type { ExploreControls } from "@/features/explore/lib/controls";
import { focusRect } from "@/features/explore/lib/focus-rect";
import { createExploreScene } from "@/features/explore/lib/scene";
import type { ExploreScene, ScreenRect } from "@/features/explore/lib/scene";
import { useLibrarySaveRadius } from "@/features/library/view-state";
import styles from "./styles.module.css";

declare global {
  interface Window {
    /** The mounted Explore scene, for the benchmark and proof scripts that drive its camera. */
    pondExplore?: ExploreScene;
  }
}

/** Any CSS colour as 0–255 RGB, read back through a 1 px canvas so tokens in any colour space work. */
/**
 * The placeholder for cards with no colour yet: the Library's card surface as the page shows it. Surface tokens are
 * translucent, so they're painted over the opaque background first, or their alpha would be dropped and read as black.
 */
export function placeholderColor(element: Element): [number, number, number] {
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

interface Focus {
  saveId: string;
  origin: ScreenRect;
  rect: ScreenRect;
  closing: boolean;
}

interface MapState {
  cards: number;
  /** Set while the map shown is a stand-in and the real one is still being laid out. */
  arranging: boolean;
}

/**
 * The Explore map for the whole Library, or one Folder and its subfolders. Drag, scroll or the arrow keys pan, with a
 * fling on release; pinch, a modifier scroll or plus and minus zoom. A click, or Enter on the card in the middle, previews
 * the card where it sits. A scope laid out for the first time opens at once on a stand-in, then settles into the map.
 */
export function ExploreView({ folderId }: { folderId?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controlsRef = useRef<ExploreControls | null>(null);
  /** Read when a settled map replaces the stand-in, so its controls stay off under an open card. */
  const focusedRef = useRef(false);
  const radius = useLibrarySaveRadius();
  const [map, setMap] = useState<MapState | null>(null);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: ExploreScene | null = null;
    let detach = () => {};
    let current = true;

    function focusCard(card: number): void {
      const shown = scene;
      if (!shown || !canvas) return;
      const saveId = shown.ids[card];
      if (!saveId) return;
      const origin = shown.cardRect(card);
      const rect = focusRect(origin, shown.aspect(card), {
        width: canvas.clientWidth,
        height: canvas.clientHeight,
      });
      focusedRef.current = true;
      controlsRef.current?.setEnabled(false);
      setFocus({ saveId, origin, rect, closing: false });
    }

    function start(target: HTMLCanvasElement, layout: ExploreLayout): void {
      const previous = scene;
      const camera = previous?.camera;
      detach();
      previous?.destroy();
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
      /** The settled map lands where the stand-in left off, then flies to show all of it. */
      created.setCamera(camera ?? created.fit());
      const controls = attachControls(created, target, focusCard);
      controlsRef.current = controls;
      if (focusedRef.current) controls.setEnabled(false);
      else if (camera) controls.fly(created.fit());
      window.pondExplore = created;
      detach = () => {
        controls.detach();
        if (controlsRef.current === controls) controlsRef.current = null;
        observer.disconnect();
      };
      setMap({ cards: layout.ids.length, arranging: layout.arranging });
    }

    const scope = folderId ? { folderId } : {};
    window.pond
      .query("explore.layout", { ...scope, quick: true })
      .then(async (layout) => {
        if (!current) return;
        start(canvas, layout);
        if (!layout.arranging) return;
        const settled = await window.pond.query("explore.layout", scope);
        if (current) start(canvas, settled);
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

  const closeFocus = useCallback(() => {
    setFocus((shown) => (shown ? { ...shown, closing: true } : shown));
  }, []);
  const closedFocus = useCallback(() => {
    setFocus(null);
    focusedRef.current = false;
    controlsRef.current?.setEnabled(true);
    canvasRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className={styles.explore}>
      {failed ? (
        <p className={styles.message}>Explore couldn’t draw this map.</p>
      ) : (
        <canvas
          ref={canvasRef}
          className={styles.canvas}
          tabIndex={0}
          data-explore-canvas=""
          data-explore-ready={map && !map.arranging ? "" : undefined}
          aria-label={
            map
              ? `Explore map of ${map.cards.toLocaleString()} Saves`
              : "Explore map"
          }
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Enter"
        />
      )}
      {map?.arranging ? (
        <Loader.Root className={styles.status}>
          <Loader.Spinner />
          Arranging {map.cards.toLocaleString()} Saves by meaning
        </Loader.Root>
      ) : null}
      {focus ? (
        <FocusCard
          key={focus.saveId}
          saveId={focus.saveId}
          origin={focus.origin}
          rect={focus.rect}
          closing={focus.closing}
          onClose={closeFocus}
          onClosed={closedFocus}
        />
      ) : null}
    </div>
  );
}
