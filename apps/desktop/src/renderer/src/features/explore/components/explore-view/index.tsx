import { FIELD_DESCRIPTORS } from "@pond/schema/filters/fields";
import { Loader } from "@pond/ui";
import type { ExploreLayout } from "@shared/explore-layout";
import log from "electron-log/renderer";
import { useCallback, useEffect, useRef, useState } from "react";
import { LensLabels } from "@/features/explore/components/lens-labels";
import {
  INITIAL_ORGANIZATION,
  Organize,
} from "@/features/explore/components/organize";
import type { Organization } from "@/features/explore/components/organize";
import { cellPlaces } from "@/features/explore/lib/cards";
import {
  attachControls,
  prefersReducedMotion,
} from "@/features/explore/lib/controls";
import type {
  ExploreCommand,
  ExploreControls,
} from "@/features/explore/lib/controls";
import {
  colourGroups,
  groupedSequence,
  pathOrder,
  figureArrangement,
} from "@/features/explore/lib/figures";
import {
  cardFacets,
  gatherCells,
  groupCards,
} from "@/features/explore/lib/lenses";
import type {
  CardFacets,
  GatheredBlock,
  Grouping,
} from "@/features/explore/lib/lenses";
import { createExploreScene } from "@/features/explore/lib/scene";
import type { ExploreScene } from "@/features/explore/lib/scene";
import { movedCards, randomCard } from "@/features/explore/lib/serendipity";
import { useLibrarySaveRadius } from "@/features/library/view-state";
import { getSourceLabel, openSave } from "@/features/saves";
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

interface MapState {
  cards: number;
  /** Set while the map shown is a stand-in and the real one is still being laid out. */
  arranging: boolean;
}

/** What the Organize panel and Show in Explore ask of the live scene. */
interface Explorer {
  organize(next: Organization): void;
  /** Flies to a Save, once its card is on the settled map. */
  show(saveId: string): void;
}

/** CSS px per world unit a jump lands at, at least: cards about 120 px long, big enough to know at a glance. */
const LANDING_ZOOM = 0.6;
/** Seconds cards take to travel to a new figure or sort, and to follow the Spacing slider. */
const ARRANGE_SECONDS = 0.7;
const SPACING_SECONDS = 0.2;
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

/**
 * The whole Library, or one Folder and its subfolders, as one figure of cards: a spiral by default, or a circle, ellipse
 * or square. Cards run along it in order of meaning, read off the map by a Hilbert walk, so each one sits beside Saves
 * like it. Organize changes the figure and the spacing, and sorts by colour, source, type, month or author first, either
 * as one figure the groups run along or as many labelled blocks; cards glide to their new places. Drag, scroll or the
 * arrow keys pan, with a fling on release; pinch, a modifier scroll or plus and minus zoom. A click, or Enter on the card
 * in the middle, opens the Save's details over the page, and closing them comes back to the same view. R jumps to any
 * Save. Saves that arrive while Explore is open take their place in the order. A scope laid out for the first time opens
 * at once on a stand-in, then settles. With `saveId`, Explore flies to that Save.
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
  const radius = useLibrarySaveRadius();
  const [map, setMap] = useState<MapState | null>(null);
  const [failed, setFailed] = useState(false);
  const [organization, setOrganization] =
    useState<Organization>(INITIAL_ORGANIZATION);
  /** Read when a new scene starts, so a refresh keeps the figure and sort on screen. */
  const organizationRef = useRef(organization);
  const [blocks, setBlocks] = useState<ReadonlyArray<GatheredBlock> | null>(
    null,
  );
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
    /** The scene's facets once read. */
    let facets: { of: ExploreScene; value: Promise<CardFacets | null> } | null =
      null;
    /** The cards in order of meaning, for the layout on screen. */
    let sequence: Int32Array = new Int32Array(0);
    /** The last organization asked for, so one that answers late for an older ask is dropped. */
    let wanted = organizationRef.current;
    /** A Save to fly to once its card is on the settled map. */
    let pendingSave: string | null = null;
    const scope = folderId ? { folderId } : {};
    const seconds = (value: number) => (prefersReducedMotion() ? 0 : value);

    function openCard(card: number): void {
      const saveId = scene?.ids[card];
      if (saveId) openSave(saveId);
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
      const grouping = await groupingFor(next);
      if (scene !== shown || wanted !== next) return;
      if (grouping && next.into === "many") {
        const gathered = gatherCells(grouping, {
          cols: layout.cols,
          rows: layout.rows,
        });
        shown.arrange(cellPlaces(gathered.cols, gathered.rows), travel);
        setBlocks(gathered.blocks);
      } else {
        shown.arrange(
          figureArrangement(
            next.figure,
            grouping ? groupedSequence(sequence, grouping) : sequence,
            next.spacing,
          ),
          travel,
        );
        setBlocks(null);
      }
      if (!frame) return;
      const fit = shown.fit();
      if (grouping && next.into === "many" && canvas) {
        const zoom = fit.zoom * (1 - HEADINGS_ROOM / canvas.clientHeight);
        controlsRef.current?.fly({
          ...fit,
          zoom,
          y: fit.y - HEADINGS_ROOM / 2 / zoom,
        });
      } else {
        controlsRef.current?.fly(fit);
      }
    }

    function command(name: ExploreCommand): boolean {
      const shown = scene;
      if (!shown || name !== "random") return false;
      const card = randomCard(shown.ids.length, Math.random);
      if (card < 0) return false;
      flyTo(card);
      return true;
    }

    function show(id: string): void {
      const card = index.get(id);
      if (!scene || !layout || layout.arranging || card === undefined) {
        pendingSave = id;
        return;
      }
      pendingSave = null;
      flyTo(card);
    }

    explorerRef.current = {
      organize(next) {
        const before = wanted;
        const spacingOnly =
          before.figure === next.figure &&
          before.sort === next.sort &&
          before.into === next.into;
        void organize(
          next,
          seconds(spacingOnly ? SPACING_SECONDS : ARRANGE_SECONDS),
          !spacingOnly,
        );
      },
      show,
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
        ),
      );
      if (organizationRef.current.sort !== "meaning") {
        void organize(organizationRef.current, 0, false);
      }
      /** A new scene lands where the last one left off; a settled one then flies to show all of it. */
      created.setCamera(camera ?? created.fit());
      const controls = attachControls(created, target, openCard, command);
      controlsRef.current = controls;
      const landing =
        pendingSave && !next.arranging ? index.get(pendingSave) : undefined;
      if (landing !== undefined) show(pendingSave ?? "");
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
      const before = layout;
      const next = await window.pond.query("explore.layout", scope);
      if (!current || layout !== before) return;
      const moved = movedCards(before, next);
      const same =
        moved === 0 &&
        next.ids.length === before.ids.length &&
        next.ids.every((id, i) => id === before.ids[i]);
      if (same) {
        /** The same cards in the same cells: only colours can have come in, which a Color sort reads from here. */
        layout = next;
        if (wanted.sort === "color")
          void organize(wanted, seconds(ARRANGE_SECONDS), false);
        return;
      }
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
      .catch((cause: unknown) => {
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
            map ? `Explore, ${map.cards.toLocaleString()} Saves` : "Explore"
          }
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Enter R"
        />
      )}
      {blocks ? <LensLabels blocks={blocks} scene={currentScene} /> : null}
      {map?.arranging ? (
        <Loader.Root className={styles.status}>
          <Loader.Spinner />
          Arranging {map.cards.toLocaleString()} Saves by meaning
        </Loader.Root>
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
    </div>
  );
}
