import { IconDice, IconMap, IconShuffle } from "@pond/icons";
import { Button, Loader, Tooltip } from "@pond/ui";
import type { ExploreLayout } from "@shared/explore-layout";
import log from "electron-log/renderer";
import { useEffect, useRef, useState } from "react";
import { FocusCard } from "@/features/explore/components/focus-card";
import {
  attachControls,
  prefersReducedMotion,
} from "@/features/explore/lib/controls";
import type {
  ExploreCommand,
  ExploreControls,
} from "@/features/explore/lib/controls";
import { focusRect } from "@/features/explore/lib/focus-rect";
import { createExploreScene } from "@/features/explore/lib/scene";
import type { ExploreScene, ScreenRect } from "@/features/explore/lib/scene";
import {
  movedCards,
  randomCard,
  shuffledCells,
} from "@/features/explore/lib/serendipity";
import { useLibrarySaveRadius } from "@/features/library/view-state";
import { onSyncRefetch } from "@/shared/lib/sync-refetch";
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
  neighbours: ReadonlyArray<string>;
  closing: boolean;
}

interface MapState {
  cards: number;
  /** Set while the map shown is a stand-in and the real one is still being laid out. */
  arranging: boolean;
}

/** What the map's own buttons and the focused card ask of the live scene. */
interface Explorer {
  command(command: ExploreCommand): boolean;
  hop(saveId: string): void;
  mapPress(x: number, y: number): void;
  close(): void;
  closed(): void;
}

/** CSS px per world unit a hop or jump lands at, at least: cards about 120 px long, big enough to know at a glance. */
const LANDING_ZOOM = 0.6;
/** Seconds the map takes to dim around a focus, and cards take to travel when they're shuffled or go home. */
const DIM_SECONDS = 0.25;
const ARRANGE_SECONDS = 0.7;
/** Quiet time after the last Save change before the map is read again, so a burst of arrivals lands at once. */
const REFRESH_MS = 1500;

/**
 * The Explore map for the whole Library, or one Folder and its subfolders. Drag, scroll or the arrow keys pan, with a
 * fling on release; pinch, a modifier scroll or plus and minus zoom. A click, or Enter on the card in the middle, previews
 * the card where it sits and dims the map around its nearest neighbours in meaning; a click on one of them, or on one in
 * the row under the preview, flies there and focuses it. Random Jump (R) flies to any Save, and Shuffle (S) deals the
 * whole map out in a random order until Back to Map (Escape). Saves that arrive while the map is open take their place
 * beside their neighbours, and nothing else moves. A scope laid out for the first time opens at once on a stand-in, then
 * settles into the map.
 */
export function ExploreView({ folderId }: { folderId?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controlsRef = useRef<ExploreControls | null>(null);
  const explorerRef = useRef<Explorer | null>(null);
  /** Read when a settled map replaces the stand-in, so its controls stay off under an open card. */
  const focusedRef = useRef(false);
  const radius = useLibrarySaveRadius();
  const [map, setMap] = useState<MapState | null>(null);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [shuffled, setShuffled] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: ExploreScene | null = null;
    let layout: ExploreLayout | null = null;
    let index = new Map<string, number>();
    let detach = () => {};
    let current = true;
    /** Bumped by every focus change, so a neighbourhood that answers late for a card no longer focused is dropped. */
    let focusToken = 0;
    let focusedCard = -1;
    let lit = new Set<number>();
    let isShuffled = false;
    /** A refresh that came while a card was focused or the map shuffled, run once it's back. */
    let refreshWaiting = false;
    const scope = folderId ? { folderId } : {};
    const seconds = (value: number) => (prefersReducedMotion() ? 0 : value);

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
      const token = ++focusToken;
      focusedCard = card;
      lit = new Set();
      focusedRef.current = true;
      controlsRef.current?.setEnabled(false);
      setFocus({ saveId, origin, rect, neighbours: [], closing: false });
      shown.highlight([card], seconds(DIM_SECONDS));
      window.pond
        .query("explore.neighbours", { saveId, ...scope })
        .then(({ ids }) => {
          if (token !== focusToken || scene !== shown) return;
          const near = ids.filter((id) => index.has(id));
          lit = new Set(near.map((id) => index.get(id) ?? -1));
          shown.highlight([card, ...lit]);
          setFocus((open) =>
            open?.saveId === saveId ? { ...open, neighbours: near } : open,
          );
        })
        .catch((cause: unknown) => {
          log.warn("[pond explore] couldn't find neighbours", cause);
        });
    }

    /** Drops the focus at once, leaving the map as dim as it is: a hop or jump is about to light another card. */
    function dropFocus(): void {
      focusToken++;
      focusedCard = -1;
      lit = new Set();
      setFocus(null);
    }

    function flyTo(card: number): void {
      const shown = scene;
      if (!shown) return;
      focusedRef.current = true;
      controlsRef.current?.setEnabled(false);
      const zoom = Math.max(shown.camera.zoom, LANDING_ZOOM);
      controlsRef.current?.fly(shown.cameraOn(card, zoom), () => {
        if (scene === shown) focusCard(card);
      });
    }

    function closeFocus(): void {
      focusToken++;
      lit = new Set();
      scene?.highlight(null, seconds(DIM_SECONDS));
      setFocus((open) => (open ? { ...open, closing: true } : open));
    }

    function closedFocus(): void {
      focusedCard = -1;
      setFocus(null);
      focusedRef.current = false;
      controlsRef.current?.setEnabled(true);
      canvas?.focus({ preventScroll: true });
      if (refreshWaiting) void refresh();
    }

    function arrange(next: boolean): void {
      const shown = scene;
      if (!shown) return;
      if (focusedCard >= 0) {
        dropFocus();
        shown.highlight(null, seconds(DIM_SECONDS));
        closedFocus();
      }
      isShuffled = next;
      setShuffled(next);
      shown.arrange(
        next ? shuffledCells(shown.ids.length, Math.random) : null,
        seconds(ARRANGE_SECONDS),
      );
      controlsRef.current?.fly(shown.fit());
      if (!next && refreshWaiting) void refresh();
    }

    function command(name: ExploreCommand): boolean {
      const shown = scene;
      if (!shown) return false;
      if (name === "random") {
        const card = randomCard(shown.ids.length, Math.random, focusedCard);
        if (card < 0) return false;
        if (focusedCard >= 0) dropFocus();
        flyTo(card);
        return true;
      }
      if (name === "shuffle") {
        arrange(true);
        return true;
      }
      if (!isShuffled) return false;
      arrange(false);
      return true;
    }

    explorerRef.current = {
      command,
      hop(saveId) {
        const card = index.get(saveId);
        if (card === undefined) return;
        dropFocus();
        flyTo(card);
      },
      mapPress(x, y) {
        const card = scene?.cardAt(x, y) ?? -1;
        if (card >= 0 && lit.has(card)) {
          dropFocus();
          flyTo(card);
        } else {
          closeFocus();
        }
      },
      close: closeFocus,
      closed: closedFocus,
    };

    function start(
      target: HTMLCanvasElement,
      next: ExploreLayout,
      settle: "fit" | "stay",
    ): void {
      const previous = scene;
      const camera = previous?.camera;
      detach();
      previous?.destroy();
      const created = createExploreScene(target, next, {
        placeholder: placeholderColor(target),
        radius,
      });
      scene = created;
      layout = next;
      index = new Map(next.ids.map((id, i) => [id, i]));
      const fit = () =>
        created.resize(
          target.clientWidth,
          target.clientHeight,
          devicePixelRatio,
        );
      const observer = new ResizeObserver(fit);
      observer.observe(target);
      fit();
      /** A new map lands where the last one left off; a settled map then flies to show all of it. */
      created.setCamera(camera ?? created.fit());
      const controls = attachControls(created, target, focusCard, command);
      controlsRef.current = controls;
      if (focusedRef.current) controls.setEnabled(false);
      else if (camera && settle === "fit") controls.fly(created.fit());
      window.pondExplore = created;
      detach = () => {
        controls.detach();
        if (controlsRef.current === controls) controlsRef.current = null;
        observer.disconnect();
      };
      setMap({ cards: next.ids.length, arranging: next.arranging });
    }

    /** Reads the map again after Saves changed: arrivals take free cells beside their neighbours and the rest stay put. */
    async function refresh(): Promise<void> {
      if (!current || !canvas || !layout || layout.arranging) return;
      if (focusedCard >= 0 || focusedRef.current || isShuffled) {
        refreshWaiting = true;
        return;
      }
      refreshWaiting = false;
      const before = layout;
      const next = await window.pond.query("explore.layout", scope);
      if (!current || layout !== before) return;
      const moved = movedCards(before, next);
      const same =
        moved === 0 &&
        next.ids.length === before.ids.length &&
        next.ids.every((id, i) => id === before.ids[i]);
      if (same) return;
      /** Only a new embedding model lays a map out again; then show all of it rather than a place that changed. */
      start(canvas, next, moved > 0 ? "fit" : "stay");
    }

    window.pond
      .query("explore.layout", { ...scope, quick: true })
      .then(async (first) => {
        if (!current) return;
        start(canvas, first, "fit");
        if (!first.arranging) return;
        const settled = await window.pond.query("explore.layout", scope);
        if (current) start(canvas, settled, "fit");
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    const stopRefresh = onSyncRefetch({
      models: ["save"],
      delayMs: REFRESH_MS,
      run: () =>
        refresh().catch((cause: unknown) => {
          log.warn("[pond explore] couldn't read the map again", cause);
        }),
    });
    return () => {
      current = false;
      stopRefresh();
      detach();
      explorerRef.current = null;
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
          tabIndex={0}
          data-explore-canvas=""
          data-explore-ready={map && !map.arranging ? "" : undefined}
          aria-label={
            map
              ? `Explore map of ${map.cards.toLocaleString()} Saves`
              : "Explore map"
          }
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Enter R S Escape"
        />
      )}
      {map && !failed ? (
        <div
          className={styles.tools}
          role="toolbar"
          aria-label="Explore"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            if (!explorerRef.current?.command("home")) return;
            event.preventDefault();
            event.stopPropagation();
            canvasRef.current?.focus({ preventScroll: true });
          }}
        >
          <Tooltip label="Random Jump">
            <Button
              size="sm"
              variant="secondary"
              aria-keyshortcuts="R"
              onClick={() => explorerRef.current?.command("random")}
            >
              <IconDice />
              Random Jump
            </Button>
          </Tooltip>
          <Tooltip label={shuffled ? "Shuffle Again" : "Shuffle"}>
            <Button
              size="sm"
              variant="secondary"
              aria-keyshortcuts="S"
              onClick={() => explorerRef.current?.command("shuffle")}
            >
              <IconShuffle />
              Shuffle
            </Button>
          </Tooltip>
          {shuffled ? (
            <Tooltip label="Back to Map">
              <Button
                size="sm"
                variant="secondary"
                aria-keyshortcuts="Escape"
                onClick={() => explorerRef.current?.command("home")}
              >
                <IconMap />
                Back to Map
              </Button>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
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
          neighbours={focus.neighbours}
          closing={focus.closing}
          onClose={() => explorerRef.current?.close()}
          onClosed={() => explorerRef.current?.closed()}
          onHop={(saveId) => explorerRef.current?.hop(saveId)}
          onMapPress={(x, y) => explorerRef.current?.mapPress(x, y)}
        />
      ) : null}
    </div>
  );
}
