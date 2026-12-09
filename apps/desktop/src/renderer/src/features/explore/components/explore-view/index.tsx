import { FIELD_DESCRIPTORS } from "@pond/schema/filters/fields";
import { Loader } from "@pond/ui";
import type { ExploreLayout } from "@shared/explore-layout";
import log from "electron-log/renderer";
import { useCallback, useEffect, useRef, useState } from "react";
import { ExploreTools } from "@/features/explore/components/explore-tools";
import type {
  ExploreArrangementName,
  FilterChoices,
} from "@/features/explore/components/explore-tools";
import { FocusCard } from "@/features/explore/components/focus-card";
import { LensLabels } from "@/features/explore/components/lens-labels";
import {
  attachControls,
  prefersReducedMotion,
} from "@/features/explore/lib/controls";
import type {
  ExploreCommand,
  ExploreControls,
} from "@/features/explore/lib/controls";
import { focusRect } from "@/features/explore/lib/focus-rect";
import {
  cardFacets,
  facetChoices,
  gatherCells,
  groupCards,
  NO_FILTER,
  shownBy,
} from "@/features/explore/lib/lenses";
import type {
  CardFacets,
  ExploreFilter,
  ExploreLens,
  GatheredBlock,
} from "@/features/explore/lib/lenses";
import { createExploreScene } from "@/features/explore/lib/scene";
import type { ExploreScene, ScreenRect } from "@/features/explore/lib/scene";
import {
  movedCards,
  randomCard,
  shuffledCells,
} from "@/features/explore/lib/serendipity";
import { useLibrarySaveRadius } from "@/features/library/view-state";
import { getSourceLabel } from "@/features/saves";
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
  gather(lens: ExploreLens | null): void;
  filter(filter: ExploreFilter): void;
  /** Flies to a Save and previews it, once its card is on the settled map. */
  show(saveId: string): void;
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
/** CSS px a gathered map keeps clear at its top, for the toolbar and the first row of group headings. */
const HEADINGS_ROOM = 56;

/** Quiet time after the last Save change before the map is read again, so a burst of arrivals lands at once. */
const REFRESH_MS = 1500;

/** The Library's name for a Type key, as its Type filter shows it. */
function kindLabel(key: string): string {
  const preset = FIELD_DESCRIPTORS.type.presets?.find(
    (entry) => entry.value === key,
  );
  return preset?.label ?? key.charAt(0).toUpperCase() + key.slice(1);
}

const GROUP_NAMES = {
  month: (savedAt: number) =>
    new Date(savedAt).toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    }),
  source: getSourceLabel,
  kind: kindLabel,
  none: {
    month: "No Date",
    source: "No Source",
    author: "No Author",
    kind: "Other",
  },
  otherAuthors: "Other Authors",
};

function choicesOf(facets: CardFacets): FilterChoices {
  return {
    kinds: facetChoices(facets.kind).map((choice) => ({
      ...choice,
      label: kindLabel(choice.value),
    })),
    sources: facetChoices(facets.source).map((choice) => ({
      ...choice,
      label: getSourceLabel(choice.value),
    })),
  };
}

/**
 * The Explore map for the whole Library, or one Folder and its subfolders. Drag, scroll or the arrow keys pan, with a
 * fling on release; pinch, a modifier scroll or plus and minus zoom. A click, or Enter on the card in the middle, previews
 * the card where it sits and dims the map around its nearest neighbours in meaning; a click on one of them, or on one in
 * the row under the preview, flies there and focuses it. Random Jump (R) flies to any Save, and Shuffle (S) deals the
 * whole map out in a random order. Gather by moves every card into labelled groups by month, source, author or kind; Back
 * to Map (Escape) brings them home. Filters fade the Saves they leave out without moving anything. Saves that arrive
 * while the map is open take their place beside their neighbours, and nothing else moves. A scope laid out for the first
 * time opens at once on a stand-in, then settles into the map. With `saveId`, the map flies to that Save and previews it.
 */
export function ExploreView({
  folderId,
  saveId,
}: {
  folderId?: string;
  saveId?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controlsRef = useRef<ExploreControls | null>(null);
  const explorerRef = useRef<Explorer | null>(null);
  /** Read when a settled map replaces the stand-in, so its controls stay off under an open card. */
  const focusedRef = useRef(false);
  const radius = useLibrarySaveRadius();
  const [map, setMap] = useState<MapState | null>(null);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [arrangement, setArrangementName] =
    useState<ExploreArrangementName>("map");
  const [blocks, setBlocks] = useState<ReadonlyArray<GatheredBlock> | null>(
    null,
  );
  const [filter, setFilterState] = useState<ExploreFilter>(NO_FILTER);
  const [choices, setChoices] = useState<FilterChoices | null>(null);
  const sceneRef = useRef<ExploreScene | null>(null);
  const currentScene = useCallback(() => sceneRef.current, []);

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
    let arranged: ExploreArrangementName = "map";
    /** The scene's facets once read, and the cards the filter keeps, or null for all. */
    let facets: { of: ExploreScene; value: Promise<CardFacets | null> } | null =
      null;
    let kept: Uint8Array | null = null;
    let wanted: ExploreFilter = NO_FILTER;
    /** A Save to fly to once its card is on the settled map. */
    let pendingSave: string | null = null;
    /** A refresh that came while a card was focused or the map rearranged, run once it's back. */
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
          const near = ids.filter((id) => {
            const at = index.get(id);
            return at !== undefined && (!kept || kept[at] === 1);
          });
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

    /** The facets for the scene on screen, read once per scene. */
    function readFacets(): Promise<CardFacets | null> {
      const shown = scene;
      if (!shown) return Promise.resolve(null);
      if (facets?.of === shown) return facets.value;
      const value = window.pond
        .query("explore.facets", scope)
        .then((read) => {
          const lined = cardFacets(shown.ids, read);
          if (scene === shown) setChoices(choicesOf(lined));
          return lined;
        })
        .catch((cause: unknown) => {
          log.warn("[pond explore] couldn't read what to gather by", cause);
          return null;
        });
      facets = { of: shown, value };
      return value;
    }

    function closeNow(shown: ExploreScene): void {
      if (focusedCard < 0 && !focusedRef.current) return;
      dropFocus();
      shown.highlight(null, seconds(DIM_SECONDS));
      closedFocus();
    }

    async function arrange(next: ExploreArrangementName): Promise<void> {
      const shown = scene;
      if (!shown || !layout || layout.arranging) return;
      const home = { cols: layout.cols, rows: layout.rows };
      let gathered: ReturnType<typeof gatherCells> | null = null;
      if (next !== "map" && next !== "shuffle") {
        const lined = await readFacets();
        if (!lined || scene !== shown) return;
        gathered = gatherCells(groupCards(next, lined, GROUP_NAMES), home);
      }
      closeNow(shown);
      arranged = next;
      setArrangementName(next);
      setBlocks(gathered?.blocks ?? null);
      shown.arrange(
        next === "shuffle"
          ? shuffledCells(shown.ids.length, Math.random)
          : gathered,
        seconds(ARRANGE_SECONDS),
      );
      const fit = shown.fit();
      if (gathered && canvas) {
        const zoom = fit.zoom * (1 - HEADINGS_ROOM / canvas.clientHeight);
        controlsRef.current?.fly({
          ...fit,
          zoom,
          y: fit.y - HEADINGS_ROOM / 2 / zoom,
        });
      } else {
        controlsRef.current?.fly(fit);
      }
      if (next === "map" && refreshWaiting) void refresh();
    }

    async function applyFilter(
      next: ExploreFilter,
      fade: number,
    ): Promise<void> {
      wanted = next;
      const shown = scene;
      if (!shown) return;
      const lined = next === NO_FILTER ? null : await readFacets();
      if (scene !== shown || wanted !== next) return;
      kept = lined ? shownBy(lined, next) : null;
      shown.filter(kept, fade);
      if (kept && focusedCard >= 0 && kept[focusedCard] !== 1) closeFocus();
    }

    function command(name: ExploreCommand): boolean {
      const shown = scene;
      if (!shown) return false;
      if (name === "random") {
        const pool = kept;
        const candidates = pool
          ? [...pool.keys()].filter((card) => pool[card] === 1)
          : null;
        const pick = randomCard(
          candidates?.length ?? shown.ids.length,
          Math.random,
          candidates ? candidates.indexOf(focusedCard) : focusedCard,
        );
        const card = candidates ? (candidates[pick] ?? -1) : pick;
        if (card < 0) return false;
        if (focusedCard >= 0) dropFocus();
        flyTo(card);
        return true;
      }
      if (name === "shuffle") {
        void arrange("shuffle");
        return true;
      }
      if (arranged === "map") return false;
      void arrange("map");
      return true;
    }

    function show(id: string): void {
      const card = index.get(id);
      if (!scene || !layout || layout.arranging || card === undefined) {
        pendingSave = id;
        return;
      }
      pendingSave = null;
      if (focusedCard >= 0) dropFocus();
      flyTo(card);
    }

    explorerRef.current = {
      command,
      gather: (lens) => void arrange(lens ?? "map"),
      filter: (next) => void applyFilter(next, seconds(DIM_SECONDS)),
      show,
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
      sceneRef.current = created;
      layout = next;
      index = new Map(next.ids.map((id, i) => [id, i]));
      arranged = "map";
      kept = null;
      setArrangementName("map");
      setBlocks(null);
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
      const landing =
        pendingSave && !next.arranging ? index.get(pendingSave) : undefined;
      if (landing !== undefined) show(pendingSave ?? "");
      else if (focusedRef.current) controls.setEnabled(false);
      else if (camera && settle === "fit") controls.fly(created.fit());
      window.pondExplore = created;
      detach = () => {
        controls.detach();
        if (controlsRef.current === controls) controlsRef.current = null;
        observer.disconnect();
      };
      setMap({ cards: next.ids.length, arranging: next.arranging });
      if (next.arranging) return;
      /** The menus list what's on the map, and a filter set on the last map carries over to this one. */
      void readFacets().then(() => {
        if (scene === created && wanted !== NO_FILTER)
          void applyFilter(wanted, 0);
      });
    }

    /** Reads the map again after Saves changed: arrivals take free cells beside their neighbours and the rest stay put. */
    async function refresh(): Promise<void> {
      if (!current || !canvas || !layout || layout.arranging) return;
      if (focusedCard >= 0 || focusedRef.current || arranged !== "map") {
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
      sceneRef.current = null;
      if (scene && window.pondExplore === scene) window.pondExplore = undefined;
      scene?.destroy();
    };
  }, [folderId, radius]);

  useEffect(() => {
    if (saveId) explorerRef.current?.show(saveId);
  }, [saveId]);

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
      {blocks ? <LensLabels blocks={blocks} scene={currentScene} /> : null}
      {map && !failed ? (
        <ExploreTools
          arrangement={arrangement}
          filter={filter}
          choices={map.arranging ? null : choices}
          onGather={(lens) => explorerRef.current?.gather(lens)}
          onFilter={(next) => {
            setFilterState(next);
            explorerRef.current?.filter(
              next.kinds.size + next.sources.size ? next : NO_FILTER,
            );
          }}
          onCommand={(name) => explorerRef.current?.command(name)}
          onEscape={() => {
            if (!explorerRef.current?.command("home")) return false;
            canvasRef.current?.focus({ preventScroll: true });
            return true;
          }}
        />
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
