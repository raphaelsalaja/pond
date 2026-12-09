import {
  Badge,
  Button,
  ContentRow,
  Dialog,
  Empty,
  Loader,
  Toggle,
  ToggleGroup,
} from "@pond/ui";
import type {
  MemoryCorrectionInput,
  MemoryViewUnit,
} from "@shared/memory-view";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  attachControls,
  createExploreScene,
  placeholderColor,
} from "@/features/explore";
import type { ExploreControls, ExploreScene } from "@/features/explore";
import { useLibrarySaveRadius } from "@/features/library/view-state";
import { MemoryDetail } from "@/features/memory/components/memory-detail";
import {
  isRetiredMemory,
  memoryActorLabel,
  memoryGroups,
  memoryKindLabel,
  memoryLabel,
  memoryMap,
  memoryStatus,
  openContradictions,
} from "@/features/memory/lib/memory-map";
import type { Contradiction } from "@/features/memory/lib/memory-map";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";
import styles from "./styles.module.css";

type Filter = "active" | "conflicts" | "retired";

/** The closest a selected memory's Saves are shown: a card 120 CSS px long. */
const FOCUS_ZOOM = 0.6;
/** World units a card spans, as Explore draws it. */
const CARD_SPAN = 200;

const MEMORY_VIEW_KEY = ["memory.view"];

const STATUS_LABELS = {
  confirmed: "Confirmed",
  stale: "Stale",
  merged: "Merged",
  forgotten: "Forgotten",
} as const;

/**
 * Every memory in the Library beside the Saves that support it. The list
 * groups memories by scope; the map, drawn by Explore, holds each memory's
 * Saves in a block; the detail pane shows its evidence and the corrections.
 * Every correction is written to the memory's file.
 */
export function MemoryView() {
  const queryClient = useQueryClient();
  const { data: view, isError: failed } = useQuery({
    queryKey: MEMORY_VIEW_KEY,
    queryFn: () => window.pond.query("memory.view", {}),
    staleTime: 0,
  });
  const [filter, setFilter] = useState<Filter>("active");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<ExploreScene | null>(null);
  const controlsRef = useRef<ExploreControls | null>(null);
  const radius = useLibrarySaveRadius();

  const conflicts = useMemo(
    () => openContradictions(view?.units ?? []),
    [view],
  );
  const units = useMemo(
    () =>
      (view?.units ?? []).filter(
        (unit) => isRetiredMemory(unit) === (filter === "retired"),
      ),
    [view, filter],
  );
  const groups = useMemo(
    () => memoryGroups(units, view?.units ?? []),
    [units, view],
  );
  const ordered = useMemo(
    () =>
      filter === "conflicts"
        ? conflicts.flatMap((pair) => [pair.claim, pair.other])
        : groups.flatMap((group) => group.units),
    [filter, conflicts, groups],
  );
  const map = useMemo(
    () => memoryMap(view ?? { saves: [] }, ordered),
    [view, ordered],
  );
  const selected = view?.units.find((unit) => unit.id === selectedId) ?? null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !map.layout.ids.length) return;
    const previous = sceneRef.current?.camera;
    const scene = createExploreScene(canvas, map.layout, {
      placeholder: placeholderColor(canvas),
      radius,
    });
    const fit = () =>
      scene.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio);
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    fit();
    scene.setCamera(previous ?? scene.fit());
    const controls = attachControls(scene, canvas, (card) => {
      const unit = map.cardUnits[card];
      if (unit) setSelectedId(unit);
    });
    sceneRef.current = scene;
    controlsRef.current = controls;
    return () => {
      controls.detach();
      observer.disconnect();
      scene.destroy();
      if (sceneRef.current === scene) sceneRef.current = null;
      if (controlsRef.current === controls) controlsRef.current = null;
    };
  }, [map, radius]);

  useEffect(() => {
    if (!selectedId) return;
    const cards = map.focusCards.get(selectedId);
    const scene = sceneRef.current;
    const canvas = canvasRef.current;
    if (!cards || !scene || !canvas) return;
    /** The middle of the memory's first row, zoomed out until the whole row fits. */
    const first = scene.cameraOn(cards[0], FOCUS_ZOOM);
    const last = scene.cameraOn(cards[1], FOCUS_ZOOM);
    const span = Math.abs(last.x - first.x) + CARD_SPAN;
    controlsRef.current?.fly({
      x: (first.x + last.x) / 2,
      y: first.y,
      zoom: Math.min(FOCUS_ZOOM, (canvas.clientWidth * 0.9) / span),
    });
  }, [selectedId, map]);

  const correct = useCallback(
    async (correction: MemoryCorrectionInput) => {
      try {
        const result = await window.pond.query("memory.correct", correction);
        if (!result.ok) throw new Error(result.error);
      } catch (error) {
        notify({
          id: "memory-correct",
          title: "Couldn't Change This Memory",
          description: errorCopy(error, "Try again."),
        });
      }
      await queryClient.invalidateQueries({ queryKey: MEMORY_VIEW_KEY });
    },
    [queryClient],
  );

  if (failed) {
    return (
      <div className={styles.root}>
        <Empty.Root role="alert" className={styles.empty}>
          <Empty.Title>Couldn&apos;t Load Memory</Empty.Title>
          <Empty.Description>
            Check that the Library is available, then try again.
          </Empty.Description>
        </Empty.Root>
      </div>
    );
  }
  if (!view) {
    return (
      <div className={styles.root}>
        <Loader.Root className={styles.empty}>
          <Loader.Spinner />
          Loading memory
        </Loader.Root>
      </div>
    );
  }

  return (
    <div className={styles.root}>
      <nav className={styles.list} aria-label="Memories">
        <header className={styles["list-header"]}>
          <h2 className={styles.heading}>Memory</h2>
          <ToggleGroup
            aria-label="Show"
            value={[filter]}
            onValueChange={(value) => {
              const next = value[0];
              if (
                next === "active" ||
                next === "conflicts" ||
                next === "retired"
              ) {
                setFilter(next);
              }
            }}
          >
            <Toggle type="button" size="sm" value="active">
              In Use
            </Toggle>
            <Toggle type="button" size="sm" value="conflicts">
              Contradictions
              {conflicts.length ? (
                <Badge.Root className={styles.count} tone="accent">
                  {conflicts.length}
                </Badge.Root>
              ) : null}
            </Toggle>
            <Toggle type="button" size="sm" value="retired">
              Retired
            </Toggle>
          </ToggleGroup>
        </header>
        {filter === "conflicts" ? (
          <Contradictions
            pairs={conflicts}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onCorrect={correct}
          />
        ) : groups.length ? (
          <div className={styles.groups} data-scroll-fade="vertical">
            {groups.map((group) => (
              <section key={group.key} className={styles.group}>
                <h3 className={styles["group-title"]}>{group.label}</h3>
                <ul className={styles.units}>
                  {group.units.map((unit) => {
                    const status = memoryStatus(unit);
                    return (
                      <li key={unit.id}>
                        <ContentRow.Root className={styles.row}>
                          <ContentRow.Trigger
                            className={styles.unit}
                            aria-current={unit.id === selectedId || undefined}
                            onClick={() => setSelectedId(unit.id)}
                          >
                            <ContentRow.Content>
                              <ContentRow.Title>
                                {memoryLabel(unit)}
                              </ContentRow.Title>
                              <ContentRow.Description>
                                {memoryKindLabel(unit)}
                                {unit.saves.length
                                  ? ` · ${unit.saves.length} ${unit.saves.length === 1 ? "Save" : "Saves"}`
                                  : ""}
                              </ContentRow.Description>
                            </ContentRow.Content>
                            {status === "active" ? null : (
                              <Badge.Root
                                className={styles.badge}
                                tone={
                                  status === "confirmed" ? "accent" : "neutral"
                                }
                              >
                                {STATUS_LABELS[status]}
                              </Badge.Root>
                            )}
                          </ContentRow.Trigger>
                        </ContentRow.Root>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <Empty.Root role="status" className={styles.empty}>
            <Empty.Title>
              {filter === "active" ? "No Memory Yet" : "Nothing Retired"}
            </Empty.Title>
            <Empty.Description>
              {filter === "active"
                ? "Set Up Memory in a fish chat, or let a fish learn from your Saves."
                : "Memories you mark stale, merge or forget stay here, out of recall."}
            </Empty.Description>
          </Empty.Root>
        )}
        {view.issues ? (
          <p className={styles.issues}>
            {view.issues === 1
              ? "1 memory file can't be read."
              : `${view.issues} memory files can't be read.`}
          </p>
        ) : null}
      </nav>
      <div className={styles.map}>
        {map.layout.ids.length ? (
          <canvas
            ref={canvasRef}
            className={styles.canvas}
            tabIndex={0}
            data-explore-canvas=""
            aria-label={`Map of the ${map.layout.ids.length.toLocaleString()} Saves these memories cite`}
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Enter"
          />
        ) : (
          <p className={styles.message}>
            These memories don&apos;t cite any Saves.
          </p>
        )}
      </div>
      {selected ? (
        <MemoryDetail
          key={selected.id}
          unit={selected}
          view={view}
          onCorrect={correct}
          onSelect={setSelectedId}
          onClose={() => setSelectedId(null)}
        />
      ) : null}
    </div>
  );
}

function dateLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Memories that disagree, a pair at a time. Pond never picks one: Confirm
 * keeps the one the person says is right and marks the other stale, Forget
 * drops one, and Merge keeps the newer wording when both say the same thing.
 */
function Contradictions({
  pairs,
  selectedId,
  onSelect,
  onCorrect,
}: {
  pairs: ReadonlyArray<Contradiction<MemoryViewUnit>>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCorrect: (correction: MemoryCorrectionInput) => Promise<void>;
}) {
  if (!pairs.length) {
    return (
      <Empty.Root role="status" className={styles.empty}>
        <Empty.Title>No Contradictions</Empty.Title>
        <Empty.Description>
          When a fish learns something that disagrees with a memory, both show
          here for you to settle.
        </Empty.Description>
      </Empty.Root>
    );
  }
  const side = (unit: MemoryViewUnit, other: MemoryViewUnit) => (
    <div className={styles.side}>
      <ContentRow.Root className={styles.row}>
        <ContentRow.Trigger
          className={styles.unit}
          aria-current={unit.id === selectedId || undefined}
          onClick={() => onSelect(unit.id)}
        >
          <ContentRow.Content>
            <ContentRow.Title className={styles["side-text"]}>
              {unit.body}
            </ContentRow.Title>
            <ContentRow.Description>
              {memoryActorLabel(unit.actor)}, {dateLabel(unit.recordedAt)}
            </ContentRow.Description>
          </ContentRow.Content>
        </ContentRow.Trigger>
      </ContentRow.Root>
      <div className={styles.actions}>
        <Button
          size="xs"
          variant="secondary"
          onClick={async () => {
            await onCorrect({ action: "confirm", id: unit.id });
            await onCorrect({ action: "stale", id: other.id });
          }}
        >
          Confirm
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            Dialog.confirm({
              title: "Forget This Memory",
              description:
                "Fish and agents stop reading it, and fish won't learn it again. Its file stays in your Library's memory folder.",
              confirmLabel: "Forget",
              confirmVariant: "destructive",
              onConfirm: () => onCorrect({ action: "forget", id: unit.id }),
            })
          }
        >
          Forget
        </Button>
      </div>
    </div>
  );
  return (
    <div className={styles.groups} data-scroll-fade="vertical">
      <p className={styles.hint}>
        Confirm keeps one and marks the other stale.
      </p>
      <ul className={styles.pairs}>
        {pairs.map((pair) => (
          <li key={pair.key} className={styles.pair}>
            {side(pair.claim, pair.other)}
            {side(pair.other, pair.claim)}
            <Button
              className={styles.merge}
              size="xs"
              variant="ghost"
              onClick={() =>
                void onCorrect({
                  action: "merge",
                  id: pair.claim.id,
                  from: pair.other.id,
                })
              }
            >
              They Say the Same Thing
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
