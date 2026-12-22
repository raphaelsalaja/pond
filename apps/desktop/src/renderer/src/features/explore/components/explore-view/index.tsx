import { IconFilterPlus, IconXmark } from "@pond/icons";
import { FIELD_DESCRIPTORS } from "@pond/schema/filters/fields";
import { Button, Loader, Tooltip } from "@pond/ui";
import type { ExploreLayout } from "@shared/explore-layout";
import { exploreScope } from "@shared/explore-layout";
import log from "electron-log/renderer";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { CardView } from "@/features/explore/components/card-view";
import type { OpenCard } from "@/features/explore/components/card-view";
import { ExploreSearch } from "@/features/explore/components/explore-search";
import { GroupFrame } from "@/features/explore/components/group-frame";
import {
  INITIAL_ORGANIZATION,
  Organize,
} from "@/features/explore/components/organize";
import type { Organization } from "@/features/explore/components/organize";
import { cellBounds, fitCamera } from "@/features/explore/lib/cards";
import {
  closeExplore,
  closeExploreOnEscape,
} from "@/features/explore/lib/close-explore";
import {
  attachControls,
  prefersReducedMotion,
} from "@/features/explore/lib/controls";
import type {
  LassoInput,
  ExploreCommand,
  ExploreControls,
} from "@/features/explore/lib/controls";
import {
  colourGroups,
  groupedSequence,
  pathOrder,
  figureArrangement,
} from "@/features/explore/lib/figures";
import { alignGroups, zoomsIn } from "@/features/explore/lib/groups";
import { LASSO_STEP } from "@/features/explore/lib/lasso";
import type { LoopPoint } from "@/features/explore/lib/lasso";
import { layoutCache } from "@/features/explore/lib/layout-cache";
import { lensSetting } from "@/features/explore/lib/lens";
import { cardFacets, groupCards } from "@/features/explore/lib/lenses";
import type { CardFacets, Grouping } from "@/features/explore/lib/lenses";
import { provisional, reconcile } from "@/features/explore/lib/reconcile";
import { createExploreScene } from "@/features/explore/lib/scene";
import type {
  ExploreArrangement,
  ExploreScene,
} from "@/features/explore/lib/scene";
import { randomCard } from "@/features/explore/lib/serendipity";
import { useLibrarySaveRadius } from "@/features/library/view-state";
import { getSourceLabel, SaveSelectionBar } from "@/features/saves";
import { SelectionBar } from "@/shared/components/selection-bar";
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
  return tokenColor(
    element,
    ["--ds-background-primary", "--ds-surface-secondary"],
    [238, 238, 238],
  );
}

/** The ring colour of cards the lasso caught: the theme's accent, 0–1. */
function accentColor(element: Element): [number, number, number] {
  const [r, g, b] = tokenColor(element, ["--ds-accent"], [0, 120, 214]);
  return [r / 255, g / 255, b / 255];
}

/** A colour token as RGB 0–255, each later token painted over the one before. */
function tokenColor(
  element: Element,
  tokens: ReadonlyArray<string>,
  fallback: [number, number, number],
): [number, number, number] {
  const style = getComputedStyle(element);
  const probe = new OffscreenCanvas(1, 1).getContext("2d", {
    willReadFrequently: true,
  });
  if (!probe) return fallback;
  for (const token of tokens) {
    const value = style.getPropertyValue(token).trim();
    if (!value) continue;
    probe.fillStyle = value;
    probe.fillRect(0, 0, 1, 1);
  }
  const [r = fallback[0], g = fallback[1], b = fallback[2]] =
    probe.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

interface MapState {
  cards: number;
  /** Set while the map shown is a stand-in and the real one is still being laid out. */
  arranging: boolean;
  /** Set while the map shown is real but Saves that arrived since stand in a spiral until they are placed. */
  placing: boolean;
}

/** What's gathered on the map instead of the whole of it: a search's matches, or a Save and those like it. */
interface Found {
  label: string;
  /** Save ids, best first. */
  ids: ReadonlyArray<string>;
  /** A selection already names its size, so its label stands alone. */
  uncounted?: true;
}

/** What the Organize panel, the search and Show in Explore ask of the live scene. */
interface Explorer {
  organize(next: Organization): void;
  /** Gathers these Saves in the middle and fades the rest away; null brings the whole map back. */
  find(found: Found | null): void;
  /** Flies to a Save, once its card is on the settled map. */
  show(saveId: string): void;
  /** Lets go of every card the lasso caught. */
  clearSelection(): void;
}

/** The search and the selection bar take turns at the bottom of the map, each growing out of the other. */
const DOCK = "explore-dock";

const HitsSchema = z.object({
  hits: z.array(z.object({ id: z.string() })).catch([]),
});
/** The most Saves a search or See Similar gathers. */
const FOUND_LIMIT = 500;
/** Seconds the cards take to stand out of the map, or sink back into it. */
const DEPTH_SECONDS = 0.6;

/** CSS px per world unit a jump lands at, at least: cards about 120 px long, big enough to know at a glance. */
const LANDING_ZOOM = 0.6;
/** Seconds cards take to all but reach a new figure or sort, and to follow the Spacing slider as it moves. */
const ARRANGE_SECONDS = 0.25;
const SPACING_SECONDS = 0.12;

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

/**
 * The whole Library, or one Folder and its subfolders, as one figure of cards filling the page: a circle by default,
 * or an ellipse or square, flat or in 3D. Cards run along it in order of meaning, read off the map by a Hilbert walk, so
 * each one sits beside Saves like it. Organize changes the figure, spacing and depth, and sorts by colour, source, type,
 * month or author first, either as one figure the groups run along or as many groups, each its own figure, set out in
 * rings, a grid, a row or a column; cards glide to their new places. Cards under the pointer swell and rise, as under a
 * lens, and in many groups the group under the pointer is framed and named, and a click zooms in to it. The search
 * gathers the Saves that match into the middle. Drag, scroll or the arrow keys pan, with a fling on release; pinch, a
 * modifier scroll or plus and minus zoom. A click, or Enter on the card in the middle, shows the Save on its own, with
 * See Similar and Open for its details. R jumps to any Save. Saves that arrive while Explore is open take their place in
 * the order. A scope laid out for the first time opens at once on a stand-in, then settles. With `saveId`, Explore flies
 * to that Save.
 */
export function ExploreView({
  folderId,
  saveId,
  details,
}: {
  folderId?: string;
  saveId?: string;
  /** A Save's Details pane, shown beside a card opened on its own. */
  details?: (id: string) => ReactNode;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controlsRef = useRef<ExploreControls | null>(null);
  const explorerRef = useRef<Explorer | null>(null);
  const radius = useLibrarySaveRadius();
  const [map, setMap] = useState<MapState | null>(null);
  const [failed, setFailed] = useState(false);
  const [organization, setOrganization] =
    useState<Organization>(INITIAL_ORGANIZATION);
  /** Read when a new scene starts, so a refresh keeps the figure and sort on screen. */
  const organizationRef = useRef(organization);
  const [groups, setGroups] = useState<ReadonlyArray<{
    label: string;
    count: number;
  }> | null>(null);
  const [found, setFound] = useState<{
    label: string;
    count: number | null;
  } | null>(null);
  const [searching, setSearching] = useState(false);
  const [opened, setOpened] = useState<OpenCard | null>(null);
  /** The Saves the lasso caught, in the order they were caught. */
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  /** The lasso's stroke while a Shift-drag draws it. */
  const lassoRef = useRef<SVGPathElement>(null);
  const openedRef = useRef<{ card: number } | null>(null);
  const sceneRef = useRef<ExploreScene | null>(null);
  const currentScene = useCallback(() => sceneRef.current, []);

  /**
   * A layout effect, so a cached map's scene exists before the route's first paint and that paint already carries it;
   * the scene's own first frame then lands in the same frame instead of one or two shell frames later.
   */
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: ExploreScene | null = null;
    let layout: ExploreLayout | null = null;
    let index = new Map<string, number>();
    let detach = () => {};
    let current = true;
    /** The scene's facets once read. */
    let facets: { of: ExploreScene; value: Promise<CardFacets | null> } | null =
      null;
    /** The cards in order of meaning, for the layout on screen. */
    let sequence: Int32Array = new Int32Array(0);
    /** The last organization asked for, so one that answers late for an older ask is dropped. */
    let wanted = organizationRef.current;
    /** A Save to fly to once its card is on the settled map. */
    let pendingSave: string | null = null;
    /** The last map on screen whose cells were all real, which a placing map's correction is measured from. */
    let real: ExploreLayout | null = null;
    /** Map reads asked so far, and the latest one taken: a read asked before it is older than the map on screen. */
    let asked = 0;
    let taken = 0;
    const scope = folderId ? { folderId } : {};
    const seconds = (value: number) => (prefersReducedMotion() ? 0 : value);

    /** The map's last arrangement before a search, which a search leaves the cards it doesn't find in. */
    let placed: ExploreArrangement | null = null;
    /** What's gathered on the map, or null for all of it. */
    let finding: Found | null = null;
    /** The cards the lasso caught, and the loop a Shift-drag is drawing, if one is. */
    let caught = new Set<number>();
    let loop: Array<LoopPoint> | null = null;

    /** Rings the caught cards, plus `extra` while a lasso is still being drawn, and tells the page which Saves. */
    function ring(extra: ReadonlyArray<number> = []): void {
      const shown = scene;
      if (!shown) return;
      const all = new Set([...caught, ...extra]);
      shown.select([...all]);
      setSelected(
        [...all].flatMap((card) => {
          const id = shown.ids[card];
          return id ? [id] : [];
        }),
      );
    }

    function clearSelection(): boolean {
      if (caught.size === 0 && !loop) return false;
      caught = new Set();
      loop = null;
      lassoRef.current?.setAttribute("d", "");
      ring();
      return true;
    }

    /** Shift-drag draws a lasso that adds what it surrounds; Shift-click adds a card or takes it out. */
    const lasso: LassoInput = {
      begin(px, py) {
        loop = [{ x: px, y: py }];
      },
      extend(px, py) {
        if (!loop) return;
        const last = loop.at(-1);
        if (last && Math.hypot(px - last.x, py - last.y) < LASSO_STEP) return;
        loop.push({ x: px, y: py });
        lassoRef.current?.setAttribute(
          "d",
          `M${loop.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}Z`,
        );
        ring(scene?.cardsIn(loop) ?? []);
      },
      finish() {
        const drawn = loop;
        loop = null;
        lassoRef.current?.setAttribute("d", "");
        if (!drawn || !scene) return;
        for (const card of scene.cardsIn(drawn)) caught.add(card);
        ring();
      },
      toggle(px, py) {
        const card = scene?.cardAt(px, py) ?? -1;
        if (card < 0) return false;
        if (caught.has(card)) caught.delete(card);
        else caught.add(card);
        ring();
        return true;
      },
    };

    function openCard(card: number): void {
      const shown = scene;
      const saveId = shown?.ids[card];
      if (!shown || !saveId) return;
      openedRef.current = { card };
      controlsRef.current?.setEnabled(false);
      setOpened({
        id: saveId,
        from: shown.drawnRect(card),
        aspect: shown.aspect(card),
      });
    }

    /** A click on a small group zooms in to it, rather than opening the card under the pointer. */
    function clickGroup(px: number, py: number): boolean {
      const shown = scene;
      /** A click on the empty map lets the lasso's catch go first. */
      if (shown && caught.size > 0 && shown.cardAt(px, py) < 0)
        return clearSelection();
      if (!shown || !canvas || finding) return false;
      const group = shown.groupAt(px, py);
      const rect = group >= 0 ? shown.groupRect(group) : null;
      if (!rect || !zoomsIn(rect, canvas.clientWidth, canvas.clientHeight)) {
        return false;
      }
      const x0 = shown.camera.x - canvas.clientWidth / 2 / shown.camera.zoom;
      const y0 = shown.camera.y - canvas.clientHeight / 2 / shown.camera.zoom;
      const zoom = shown.camera.zoom;
      controlsRef.current?.fly(
        fitCamera(
          {
            minX: x0 + rect.left / zoom,
            minY: y0 + rect.top / zoom,
            maxX: x0 + (rect.left + rect.width) / zoom,
            maxY: y0 + (rect.top + rect.height) / zoom,
          },
          canvas.clientWidth,
          canvas.clientHeight,
        ),
      );
      return true;
    }

    function flyTo(card: number): void {
      const shown = scene;
      if (!shown) return;
      const zoom = Math.max(shown.camera.zoom, LANDING_ZOOM);
      controlsRef.current?.fly(shown.cameraOn(card, zoom));
    }

    /** The facets for the scene on screen, read once per scene. */
    function readFacets(): Promise<CardFacets | null> {
      const shown = scene;
      if (!shown) return Promise.resolve(null);
      if (facets?.of === shown) return facets.value;
      const value = window.pond
        .query("explore.facets", scope)
        .then((read) => cardFacets(shown.ids, read))
        .catch((cause: unknown) => {
          log.warn("[pond explore] couldn't read what to sort by", cause);
          return null;
        });
      facets = { of: shown, value };
      return value;
    }

    async function groupingFor(next: Organization): Promise<Grouping | null> {
      if (next.sort === "meaning" || !layout) return null;
      if (next.sort === "color") return colourGroups(layout.colors, "No Color");
      const lined = await readFacets();
      return lined ? groupCards(next.sort, lined, GROUP_NAMES) : null;
    }

    /**
     * Lays the cards out as `next` asks, gliding there over `travel` seconds, then frames the result unless `frame` is
     * false.
     */
    async function organize(
      next: Organization,
      travel: number,
      frame: boolean,
    ): Promise<void> {
      wanted = next;
      const shown = scene;
      if (!shown || !layout) return;
      shown.setDepth(next.depth, travel === 0 ? 0 : seconds(DEPTH_SECONDS));
      shown.setLens(lensSetting(next.lensSize, next.lensPower));
      const grouping = await groupingFor(next);
      if (scene !== shown || wanted !== next) return;
      if (grouping && next.into === "many") {
        const aligned = alignGroups(grouping, sequence, next);
        placed = aligned.places;
        shown.setGroups(finding ? null : aligned.boxes);
        setGroups(aligned.boxes);
      } else {
        placed = figureArrangement(
          next.figure,
          grouping ? groupedSequence(sequence, grouping) : sequence,
          next.spacing,
          sequence.length,
          next.drawn,
        );
        shown.setGroups(null);
        setGroups(null);
      }
      if (finding) {
        gather(finding, travel, frame);
        return;
      }
      shown.arrange(placed, travel);
      if (frame) controlsRef.current?.fly(shown.fit());
    }

    /** Lays the found cards out as the figure, best first, in the middle; the rest stay where they were and fade. */
    function gather(next: Found, travel: number, frame: boolean): number {
      const shown = scene;
      if (!shown || !placed) return 0;
      const cards = next.ids.flatMap((id) => {
        const card = index.get(id);
        return card === undefined ? [] : [card];
      });
      const order = Int32Array.from(cards);
      const figure = figureArrangement(
        wanted.figure,
        order,
        wanted.spacing,
        shown.ids.length,
        wanted.drawn,
      );
      const left = Float32Array.from(placed.left);
      const top = Float32Array.from(placed.top);
      const mask = new Uint8Array(shown.ids.length);
      for (const card of order) {
        left[card] = figure.left[card] ?? 0;
        top[card] = figure.top[card] ?? 0;
        mask[card] = 1;
      }
      shown.setGroups(null);
      shown.arrange({ left, top }, travel);
      shown.filter(mask, seconds(ARRANGE_SECONDS));
      if (frame && canvas && order.length > 0) {
        controlsRef.current?.fly(
          fitCamera(
            cellBounds(
              Float32Array.from(order, (card) => left[card] ?? 0),
              Float32Array.from(order, (card) => top[card] ?? 0),
            ),
            canvas.clientWidth,
            canvas.clientHeight,
          ),
        );
      }
      return order.length;
    }

    function find(next: Found | null): void {
      finding = next;
      const shown = scene;
      if (!shown) return;
      if (next) {
        const count = gather(next, seconds(ARRANGE_SECONDS), true);
        setFound({ label: next.label, count: next.uncounted ? null : count });
        return;
      }
      setFound(null);
      shown.filter(null, seconds(ARRANGE_SECONDS));
      void organize(wanted, seconds(ARRANGE_SECONDS), true);
    }

    function command(name: ExploreCommand): boolean {
      if (name === "home" && clearSelection()) return true;
      const shown = scene;
      if (!shown || name !== "random") return false;
      const card = randomCard(shown.ids.length, Math.random);
      if (card < 0) return false;
      flyTo(card);
      return true;
    }

    function show(id: string): void {
      const card = index.get(id);
      if (!scene || !layout || provisional(layout) || card === undefined) {
        pendingSave = id;
        return;
      }
      pendingSave = null;
      flyTo(card);
    }

    explorerRef.current = {
      organize(next) {
        const before = wanted;
        /** Only the lens changed: the cards stay where they are. */
        if (
          before.lensSize !== next.lensSize ||
          before.lensPower !== next.lensPower
        ) {
          wanted = next;
          scene?.setLens(lensSetting(next.lensSize, next.lensPower));
          if (
            before.figure === next.figure &&
            before.drawn === next.drawn &&
            before.spacing === next.spacing &&
            before.depth === next.depth &&
            before.sort === next.sort &&
            before.into === next.into &&
            before.align === next.align &&
            before.order === next.order &&
            before.gap === next.gap
          )
            return;
        }
        /** A slider moving: cards follow it closely, and the camera stays put. */
        const sliding =
          before.figure === next.figure &&
          before.drawn === next.drawn &&
          before.sort === next.sort &&
          before.into === next.into &&
          before.align === next.align &&
          before.order === next.order;
        void organize(
          next,
          seconds(sliding ? SPACING_SECONDS : ARRANGE_SECONDS),
          !sliding,
        );
      },
      find,
      show,
      clearSelection: () => void clearSelection(),
    };

    function start(
      target: HTMLCanvasElement,
      next: ExploreLayout,
      settle: "fit" | "stay",
    ): void {
      const previous = scene;
      const camera = previous?.camera;
      detach();
      /** The new scene keeps the pictures already uploaded, so cards still on the map never flash back to swatches. */
      const from = previous?.handOff();
      caught = new Set();
      loop = null;
      setSelected([]);
      const created = createExploreScene(target, next, {
        placeholder: placeholderColor(target),
        accent: accentColor(target),
        radius,
        from,
      });
      scene = created;
      sceneRef.current = created;
      layoutCache.write(next);
      layout = next;
      if (!provisional(next)) real = next;
      index = new Map(next.ids.map((id, i) => [id, i]));
      sequence = pathOrder(next.cols, next.rows);
      const fit = () =>
        created.resize(
          target.clientWidth,
          target.clientHeight,
          devicePixelRatio,
        );
      const observer = new ResizeObserver(fit);
      observer.observe(target);
      fit();
      /** Cards start on the map's grid; the figure on screen takes them at once, and facets catch up for a sort. */
      created.arrange(
        figureArrangement(
          organizationRef.current.figure,
          sequence,
          organizationRef.current.spacing,
          sequence.length,
          organizationRef.current.drawn,
        ),
      );
      placed = null;
      finding = null;
      setFound(null);
      void organize(organizationRef.current, 0, false);
      /** A new scene lands where the last one left off; a settled one then flies to show all of it. */
      created.setCamera(camera ?? created.fit());
      const controls = attachControls(
        created,
        target,
        openCard,
        command,
        clickGroup,
        lasso,
      );
      controlsRef.current = controls;
      const landing =
        pendingSave && !provisional(next) ? index.get(pendingSave) : undefined;
      if (landing !== undefined) show(pendingSave ?? "");
      else if (camera && settle === "fit") controls.fly(created.fit());
      window.pondExplore = created;
      detach = () => {
        controls.detach();
        if (controlsRef.current === controls) controlsRef.current = null;
        observer.disconnect();
      };
      setMap({
        cards: next.ids.length,
        arranging: next.arranging,
        placing: next.placing,
      });
    }

    /**
     * Takes a read of the map against the one on screen: kept when only colours can have come in, drawn again when
     * Saves came, left or moved. Reads answer out of order, so one asked before the map on screen was taken is older
     * than it and is dropped. Says whether the read was taken.
     */
    function take(ask: number, next: ExploreLayout): boolean {
      if (!current || !canvas || ask < taken) return false;
      taken = ask;
      /** A stand-in spiral, or an answer that is one, is replaced wholesale. */
      if (!layout || layout.arranging || next.arranging) {
        start(canvas, next, "fit");
        return true;
      }
      /** Arrivals on a placing map stand in a spiral; measured from the last real map, their real cells aren't moves. */
      const how = reconcile(
        layout,
        next,
        layout.placing && real ? real : layout,
      );
      if (how !== "same") {
        start(canvas, next, how);
        return true;
      }
      /** The same cards in the same cells: only colours can have come in, which a Color sort reads from here. */
      layout = next;
      layoutCache.write(next);
      if (!provisional(next)) real = next;
      setMap({
        cards: next.ids.length,
        arranging: next.arranging,
        placing: next.placing,
      });
      if (pendingSave && !provisional(next)) show(pendingSave);
      if (wanted.sort === "color")
        void organize(wanted, seconds(ARRANGE_SECONDS), false);
      return true;
    }

    /** Reads the map again after Saves changed: arrivals take free cells beside their neighbours and the rest stay put. */
    async function refresh(): Promise<void> {
      if (!current || !canvas || !layout || layout.arranging) return;
      const ask = ++asked;
      take(ask, await window.pond.query("explore.layout", scope));
    }

    /**
     * A map this session already settled opens with it at once rather than painting an empty shell while the query
     * answers; the answer then either confirms it or corrects it, exactly as a Save change while open does. A quick
     * answer that is still provisional, a first map's stand-in or a map whose arrivals are being placed, is asked for
     * again without `quick`, which waits for the placement and corrects what was drawn.
     */
    const cached = layoutCache.read(exploreScope(folderId));
    if (cached) start(canvas, cached, "fit");
    const opening = ++asked;
    window.pond
      .query("explore.layout", { ...scope, quick: true })
      .then(async (first) => {
        if (!take(opening, first) || !provisional(first)) return;
        const correcting = ++asked;
        take(correcting, await window.pond.query("explore.layout", scope));
      })
      .catch((cause: unknown) => {
        /** With any map already on screen a failed read keeps it rather than falling back to an error. */
        if (scene) {
          log.warn("[pond explore] couldn't read the map again", cause);
          return;
        }
        log.error("[pond explore] couldn't draw the map", cause);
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

  useEffect(() => {
    window.addEventListener("keydown", closeExploreOnEscape);
    return () => window.removeEventListener("keydown", closeExploreOnEscape);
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
          data-explore-ready={
            map && !map.arranging && !map.placing ? "" : undefined
          }
          aria-label={
            map ? `Explore, ${map.cards.toLocaleString()} Saves` : "Explore"
          }
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Enter R Escape"
        />
      )}
      {groups && !found ? (
        <GroupFrame groups={groups} scene={currentScene} />
      ) : null}
      <svg className={styles.lasso} aria-hidden="true">
        <path ref={lassoRef} d="" />
      </svg>
      <Tooltip label="Close Explore" side="left">
        <Button
          icon
          variant="secondary"
          className={styles.close}
          aria-label="Close Explore"
          onClick={closeExplore}
        >
          <IconXmark />
        </Button>
      </Tooltip>
      {map?.arranging ? (
        <Loader.Root className={styles.status}>
          <Loader.Spinner />
          Arranging {map.cards.toLocaleString()} Saves by meaning
        </Loader.Root>
      ) : null}
      {map && !failed && !map.arranging && selected.length > 0 && !opened ? (
        <SaveSelectionBar
          layoutId={DOCK}
          saves={selected}
          onClear={() => explorerRef.current?.clearSelection()}
          leading={
            <SelectionBar.Action
              label="Show Only These"
              onClick={() => {
                const explorer = explorerRef.current;
                explorer?.find({
                  label: `${selected.length.toLocaleString()} Selected`,
                  ids: selected,
                  uncounted: true,
                });
                explorer?.clearSelection();
              }}
            >
              <IconFilterPlus />
            </SelectionBar.Action>
          }
        />
      ) : null}
      {map && !failed && !map.arranging && selected.length === 0 ? (
        <ExploreSearch
          layoutId={DOCK}
          showing={found}
          busy={searching}
          onSearch={(query) => {
            setSearching(true);
            void window.pond
              .query("saves.retrieve", {
                query,
                folderId,
                limit: FOUND_LIMIT,
              })
              .then((result) => {
                const ids = HitsSchema.parse(result).hits.map((hit) => hit.id);
                explorerRef.current?.find({ label: query, ids });
              })
              .catch((cause: unknown) => {
                log.warn("[pond explore] couldn't search the map", cause);
              })
              .finally(() => setSearching(false));
          }}
          onClear={() => explorerRef.current?.find(null)}
        />
      ) : null}
      {map && !failed ? (
        <Organize
          value={organization}
          disabled={map.arranging}
          onChange={(next) => {
            organizationRef.current = next;
            setOrganization(next);
            explorerRef.current?.organize(next);
          }}
        />
      ) : null}
      {opened ? (
        <CardView
          key={opened.id}
          card={opened}
          back={() => {
            const card = openedRef.current?.card;
            const shown = sceneRef.current;
            return shown && card !== undefined ? shown.drawnRect(card) : null;
          }}
          onClose={() => {
            setOpened(null);
            openedRef.current = null;
            controlsRef.current?.setEnabled(true);
          }}
          details={details}
        />
      ) : null}
    </div>
  );
}
