import { IconSparkle } from "@pond/icons";
import {
  Button,
  Popover,
  Slider,
  Toggle,
  ToggleGroup,
  Tooltip,
} from "@pond/ui";
import { useMemo, useState } from "react";
import { SilhouetteCreator } from "@/features/explore/components/silhouette-creator";
import { figurePoints, SPACING } from "@/features/explore/lib/figures";
import type { ExploreFigure, Silhouette } from "@/features/explore/lib/figures";
import { GROUP_SPACING } from "@/features/explore/lib/groups";
import type { GroupAlignment, GroupOrder } from "@/features/explore/lib/groups";
import { DEPTH } from "@/features/explore/lib/lens";
import type { ExploreLens } from "@/features/explore/lib/lenses";
import styles from "./styles.module.css";

/** What the Library is sorted by before it's laid out: meaning alone, or a colour or facet first. */
export type ExploreSort = "meaning" | "color" | ExploreLens;

export interface Organization {
  figure: ExploreFigure;
  /** The silhouette the custom figure fills, once one is drawn or uploaded. */
  drawn: Silhouette | null;
  spacing: number;
  /** Card lengths the cards stand out of the map in 3D; 0 is flat. */
  depth: number;
  sort: ExploreSort;
  /** Many sets each group out as its own figure; one runs the groups on along one figure. */
  into: "one" | "many";
  /** How Many Groups sets its groups out, which comes first, and how far apart they sit. */
  align: GroupAlignment;
  order: GroupOrder;
  gap: number;
}

export const INITIAL_ORGANIZATION: Organization = {
  figure: "circle",
  drawn: null,
  spacing: SPACING.initial,
  depth: DEPTH.initial,
  sort: "meaning",
  into: "one",
  align: "horizontal",
  order: "size",
  gap: GROUP_SPACING.initial,
};

const FIGURES: ReadonlyArray<{ figure: ExploreFigure; label: string }> = [
  { figure: "circle", label: "Circle" },
  { figure: "ellipse", label: "Ellipse" },
  { figure: "square", label: "Square" },
  { figure: "custom", label: "Custom" },
];

const SORTS: ReadonlyArray<{ sort: ExploreSort; label: string }> = [
  { sort: "meaning", label: "Meaning" },
  { sort: "color", label: "Color" },
  { sort: "source", label: "Source" },
  { sort: "kind", label: "Type" },
  { sort: "month", label: "Month" },
  { sort: "author", label: "Author" },
];

type Dot = readonly [number, number, number];

/** Each layout's picture: dots in CSS px round the middle of a 48 px square, and their radii. */
const ALIGNMENTS: ReadonlyArray<{
  align: GroupAlignment;
  label: string;
  dots: ReadonlyArray<Dot>;
}> = [
  {
    align: "rings",
    label: "Rings",
    dots: [
      [0, 0, 6],
      ...Array.from({ length: 6 }, (_, i): Dot => {
        const angle = -Math.PI / 2 + (i * Math.PI) / 3;
        return [Math.cos(angle) * 15, Math.sin(angle) * 15, 3.5];
      }),
    ],
  },
  {
    align: "grid",
    label: "Grid",
    dots: [-1, 0, 1].flatMap((row) =>
      [-1, 0, 1].map((col): Dot => [col * 12, row * 12, 4]),
    ),
  },
  {
    align: "horizontal",
    label: "Horizontal",
    dots: [-1, 0, 1].map((col): Dot => [col * 14, 0, 5]),
  },
  {
    align: "vertical",
    label: "Vertical",
    dots: [-1, 0, 1].map((row): Dot => [0, row * 14, 5]),
  },
];

const GROUPINGS = ["one", "many"] as const;
const ORDERS = ["size", "title"] as const;
const STYLES = ["flat", "3d"] as const;

type Panel = "menu" | "shape" | "creator" | "sort" | "align";

/** The Custom tile's picture before anything is drawn: a plus of dots. */
const PLUS = circles(
  [-3, -2, -1, 0, 1, 2, 3].flatMap((step): Array<Dot> =>
    step === 0
      ? [[0, 0, 1.8]]
      : [
          [step * 4.5, 0, 1.8],
          [0, step * 4.5, 1.8],
        ],
  ),
);

/** Dots in each figure's picture. */
const DOTS = 90;
const PICTURE = 48;
const DOT = 1.4;

/** The first of `options` a toggle group says is pressed, or undefined when it was pressed off. */
function pressed<Value>(
  options: ReadonlyArray<Value>,
  values: ReadonlyArray<unknown>,
): Value | undefined {
  return options.find((option) => values.includes(option));
}

/** A slider's one value, from Base UI's number-or-list. */
function single(next: number | ReadonlyArray<number>): number | undefined {
  return [next].flat()[0];
}

/** Tiny circles as one path, each drawn as two half-turns. */
function circles(dots: ReadonlyArray<Dot>): string {
  return dots
    .map(
      ([cx, cy, r]) =>
        `M${(cx - r).toFixed(2)} ${cy.toFixed(2)}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`,
    )
    .join("");
}

function Picture({ d }: { d: string }) {
  return (
    <svg
      className={styles.picture}
      viewBox={`${-PICTURE / 2} ${-PICTURE / 2} ${PICTURE} ${PICTURE}`}
      aria-hidden
    >
      <path d={d} />
    </svg>
  );
}

/** A figure's picture: a few dozen dots laid out exactly as the cards would be. */
function FigurePicture({
  figure,
  drawn,
}: {
  figure: ExploreFigure;
  drawn: Silhouette | null;
}) {
  const dots = useMemo(() => {
    if (figure === "custom" && !drawn) return PLUS;
    const { x, y } = figurePoints(figure, DOTS, SPACING.initial, drawn);
    const reach = Math.max(
      ...Array.from(x, (value, i) =>
        Math.max(Math.abs(value), Math.abs(y[i] ?? 0)),
      ),
      1,
    );
    const scale = (PICTURE / 2 - DOT * 2) / reach;
    return circles(
      Array.from(x, (value, i): Dot => [
        value * scale,
        (y[i] ?? 0) * scale,
        DOT,
      ]),
    );
  }, [figure, drawn]);
  return <Picture d={dots} />;
}

function SliderRow({
  label,
  min,
  max,
  step,
  value,
  onValue,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onValue: (value: number) => void;
}) {
  return (
    <Slider.Root
      min={min}
      max={max}
      step={step}
      value={value}
      onValueChange={(next: number | ReadonlyArray<number>) => {
        const one = single(next);
        if (one !== undefined) onValue(one);
      }}
      format={{ minimumFractionDigits: 1, maximumFractionDigits: 2 }}
    >
      <Slider.Label>{label}</Slider.Label>
      <Slider.Control>
        <Slider.Track>
          <Slider.Indicator />
          <Slider.Thumb />
        </Slider.Track>
      </Slider.Control>
      <Slider.Value />
    </Slider.Root>
  );
}

/**
 * Explore's one control, in the map's bottom-right corner. It opens on a menu of panels: Change Shape (the figure, flat
 * or 3D, spacing and depth), Sort Images (one figure or many groups, and what to group by) and, with many groups, Align
 * Groups (how the groups are set out, which comes first, and how far apart).
 */
export function Organize({
  value,
  disabled,
  onChange,
}: {
  value: Organization;
  disabled: boolean;
  onChange: (next: Organization) => void;
}) {
  const [panel, setPanel] = useState<Panel>("menu");
  /** The depth 3D comes back to after Flat. */
  const [lastDepth, setLastDepth] = useState(
    value.depth > 0 ? value.depth : DEPTH.initial,
  );
  const grouped = value.into === "many" && value.sort !== "meaning";
  const back = (
    <Button
      variant="secondary"
      className={styles.back}
      onClick={() => setPanel("menu")}
    >
      Back
    </Button>
  );

  return (
    <Popover.Root
      onOpenChange={(open: boolean) => {
        if (open) setPanel("menu");
      }}
    >
      <Tooltip label="Organize" side="left">
        <Button
          render={<Popover.Trigger />}
          icon
          variant="secondary"
          className={styles.trigger}
          aria-label="Organize"
          disabled={disabled}
        >
          <IconSparkle />
        </Button>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={12}>
          {panel === "menu" ? (
            <Popover.Popup className={styles.menu} aria-label="Organize">
              <Button variant="secondary" onClick={() => setPanel("shape")}>
                Change the Shape
              </Button>
              <Button variant="secondary" onClick={() => setPanel("sort")}>
                Sort Images
              </Button>
              {grouped ? (
                <Button variant="secondary" onClick={() => setPanel("align")}>
                  Align Groups
                </Button>
              ) : null}
            </Popover.Popup>
          ) : null}
          {panel === "shape" ? (
            <Popover.Popup className={styles.panel} aria-label="Change Shape">
              <Popover.Title className={styles.title}>
                Change Shape
              </Popover.Title>
              <ToggleGroup
                aria-label="Shape"
                variant="pictures"
                value={[value.figure]}
                onValueChange={(values: Array<unknown>) => {
                  const figure = pressed(
                    FIGURES.map((entry) => entry.figure),
                    values,
                  );
                  if (figure === "custom" && !value.drawn) setPanel("creator");
                  else if (figure) onChange({ ...value, figure });
                }}
              >
                {FIGURES.map((entry) => (
                  <Toggle key={entry.figure} value={entry.figure}>
                    <FigurePicture figure={entry.figure} drawn={value.drawn} />
                    <span>{entry.label}</span>
                  </Toggle>
                ))}
              </ToggleGroup>
              {value.drawn ? (
                <Button variant="secondary" onClick={() => setPanel("creator")}>
                  Edit Custom Shape
                </Button>
              ) : null}
              <ToggleGroup
                aria-label="Style"
                variant="segmented"
                value={[value.depth > 0 ? "3d" : "flat"]}
                onValueChange={(values: Array<unknown>) => {
                  const style = pressed(STYLES, values);
                  if (style === "flat") onChange({ ...value, depth: 0 });
                  if (style === "3d") onChange({ ...value, depth: lastDepth });
                }}
              >
                <Toggle value="flat" size="sm">
                  Flat
                </Toggle>
                <Toggle value="3d" size="sm">
                  3D
                </Toggle>
              </ToggleGroup>
              <SliderRow
                label="Spacing"
                min={SPACING.min}
                max={SPACING.max}
                step={0.05}
                value={value.spacing}
                onValue={(spacing) => onChange({ ...value, spacing })}
              />
              <SliderRow
                label="Depth"
                min={DEPTH.min}
                max={DEPTH.max}
                step={0.1}
                value={value.depth}
                onValue={(depth) => {
                  if (depth > 0) setLastDepth(depth);
                  onChange({ ...value, depth });
                }}
              />
              {back}
            </Popover.Popup>
          ) : null}
          {panel === "sort" ? (
            <Popover.Popup className={styles.panel} aria-label="Sort Images">
              <Popover.Title className={styles.title}>
                Sort Images
              </Popover.Title>
              <section className={styles.section}>
                <h3 className={styles.label}>Into</h3>
                <ToggleGroup
                  aria-label="Into"
                  variant="segmented"
                  disabled={value.sort === "meaning"}
                  value={[value.into]}
                  onValueChange={(values: Array<unknown>) => {
                    const into = pressed(GROUPINGS, values);
                    if (into) onChange({ ...value, into });
                  }}
                >
                  <Toggle value="one" size="sm">
                    One Group
                  </Toggle>
                  <Toggle value="many" size="sm">
                    Many Groups
                  </Toggle>
                </ToggleGroup>
              </section>
              <section className={styles.section}>
                <h3 className={styles.label}>Group By</h3>
                <ToggleGroup
                  aria-label="Group By"
                  variant="pills"
                  className={styles.sorts}
                  value={[value.sort]}
                  onValueChange={(values: Array<unknown>) => {
                    const sort = pressed(
                      SORTS.map((entry) => entry.sort),
                      values,
                    );
                    if (sort) onChange({ ...value, sort });
                  }}
                >
                  {SORTS.map((entry) => (
                    <Toggle key={entry.sort} value={entry.sort} size="sm">
                      {entry.label}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </section>
              {back}
            </Popover.Popup>
          ) : null}
          {panel === "align" ? (
            <Popover.Popup className={styles.panel} aria-label="Align Groups">
              <Popover.Title className={styles.title}>
                Align Groups
              </Popover.Title>
              <section className={styles.section}>
                <h3 className={styles.label}>Layout</h3>
                <ToggleGroup
                  aria-label="Layout"
                  variant="pictures"
                  value={[value.align]}
                  onValueChange={(values: Array<unknown>) => {
                    const align = pressed(
                      ALIGNMENTS.map((entry) => entry.align),
                      values,
                    );
                    if (align) onChange({ ...value, align });
                  }}
                >
                  {ALIGNMENTS.map((entry) => (
                    <Toggle key={entry.align} value={entry.align}>
                      <Picture d={circles(entry.dots)} />
                      <span>{entry.label}</span>
                    </Toggle>
                  ))}
                </ToggleGroup>
              </section>
              <section className={styles.section}>
                <h3 className={styles.label}>Order By</h3>
                <ToggleGroup
                  aria-label="Order By"
                  variant="segmented"
                  value={[value.order]}
                  onValueChange={(values: Array<unknown>) => {
                    const order = pressed(ORDERS, values);
                    if (order) onChange({ ...value, order });
                  }}
                >
                  <Toggle value="size" size="sm">
                    Size
                  </Toggle>
                  <Toggle value="title" size="sm">
                    Title
                  </Toggle>
                </ToggleGroup>
              </section>
              <SliderRow
                label="Spacing"
                min={GROUP_SPACING.min}
                max={GROUP_SPACING.max}
                step={0.1}
                value={value.gap}
                onValue={(gap) => onChange({ ...value, gap })}
              />
              {back}
            </Popover.Popup>
          ) : null}
          {panel === "creator" ? (
            <Popover.Popup className={styles.panel} aria-label="Shape Creator">
              <Popover.Title className={styles.title}>
                Shape Creator
              </Popover.Title>
              <SilhouetteCreator
                initial={value.drawn}
                onBack={() => setPanel("shape")}
                onUse={(drawn) => {
                  onChange({ ...value, figure: "custom", drawn });
                  setPanel("shape");
                }}
              />
            </Popover.Popup>
          ) : null}
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
