import { IconSparkle } from "@pond/icons";
import {
  Button,
  Popover,
  Slider,
  Toggle,
  ToggleGroup,
  Tooltip,
} from "@pond/ui";
import { useMemo } from "react";
import { figurePoints, SPACING } from "@/features/explore/lib/figures";
import type { ExploreFigure } from "@/features/explore/lib/figures";
import type { ExploreLens } from "@/features/explore/lib/lenses";
import styles from "./styles.module.css";

/** What the Library is sorted by before it's laid out: meaning alone, or a colour or facet first. */
export type ExploreSort = "meaning" | "color" | ExploreLens;

export interface Organization {
  figure: ExploreFigure;
  spacing: number;
  sort: ExploreSort;
  /** Many lays each group out in its own block under a heading; one runs the groups on along the figure. */
  into: "one" | "many";
}

export const INITIAL_ORGANIZATION: Organization = {
  figure: "spiral",
  spacing: SPACING.initial,
  sort: "meaning",
  into: "one",
};

const FIGURES: ReadonlyArray<{ figure: ExploreFigure; label: string }> = [
  { figure: "spiral", label: "Spiral" },
  { figure: "circle", label: "Circle" },
  { figure: "ellipse", label: "Ellipse" },
  { figure: "square", label: "Square" },
];

const SORTS: ReadonlyArray<{ sort: ExploreSort; label: string }> = [
  { sort: "meaning", label: "Meaning" },
  { sort: "color", label: "Color" },
  { sort: "source", label: "Source" },
  { sort: "kind", label: "Type" },
  { sort: "month", label: "Month" },
  { sort: "author", label: "Author" },
];

const GROUPINGS = ["one", "many"] as const;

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

/** A figure's picture: a few dozen dots laid out exactly as the cards would be. */
function FigurePicture({ figure }: { figure: ExploreFigure }) {
  /** Every dot as one path of tiny circles, each drawn as two half-turns. */
  const dots = useMemo(() => {
    const { x, y } = figurePoints(figure, DOTS, SPACING.initial);
    const reach = Math.max(
      ...Array.from(x, (value, i) =>
        Math.max(Math.abs(value), Math.abs(y[i] ?? 0)),
      ),
      1,
    );
    const scale = (PICTURE / 2 - DOT * 2) / reach;
    return Array.from(x, (value, i) => {
      const cx = value * scale - DOT;
      const cy = (y[i] ?? 0) * scale;
      return `M${cx.toFixed(2)} ${cy.toFixed(2)}a${DOT} ${DOT} 0 1 0 ${DOT * 2} 0a${DOT} ${DOT} 0 1 0 ${-DOT * 2} 0`;
    }).join("");
  }, [figure]);
  return (
    <svg
      className={styles.picture}
      viewBox={`${-PICTURE / 2} ${-PICTURE / 2} ${PICTURE} ${PICTURE}`}
      aria-hidden
    >
      <path d={dots} />
    </svg>
  );
}

/** Explore's one control, in the map's bottom-right corner: the figure the Library takes, and how it's sorted. */
export function Organize({
  value,
  disabled,
  onChange,
}: {
  value: Organization;
  disabled: boolean;
  onChange: (next: Organization) => void;
}) {
  return (
    <Popover.Root>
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
          <Popover.Popup className={styles.panel} aria-label="Organize">
            <section className={styles.section}>
              <Popover.Title className={styles.title}>
                Change the Shape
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
                  if (figure) onChange({ ...value, figure });
                }}
              >
                {FIGURES.map((entry) => (
                  <Toggle key={entry.figure} value={entry.figure}>
                    <FigurePicture figure={entry.figure} />
                    <span>{entry.label}</span>
                  </Toggle>
                ))}
              </ToggleGroup>
              <Slider.Root
                min={SPACING.min}
                max={SPACING.max}
                step={0.05}
                value={value.spacing}
                onValueChange={(next: number | ReadonlyArray<number>) => {
                  const [spacing] = [next].flat();
                  if (spacing !== undefined) onChange({ ...value, spacing });
                }}
                format={{ maximumFractionDigits: 2 }}
              >
                <Slider.Label>Spacing</Slider.Label>
                <Slider.Control>
                  <Slider.Track>
                    <Slider.Indicator />
                    <Slider.Thumb />
                  </Slider.Track>
                </Slider.Control>
                <Slider.Value />
              </Slider.Root>
            </section>
            <section className={styles.section}>
              <h3 className={styles.title}>Sort Images</h3>
              <ToggleGroup
                aria-label="Sort By"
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
              <ToggleGroup
                aria-label="Groups"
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
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
