import { IconLayers, IconPencil, IconSliders, IconSquare } from "@pond/icons";
import {
  Button,
  NumberField,
  Popover,
  Select,
  Switch,
  Toggle,
  ToggleGroup,
  Tooltip,
} from "@pond/ui";
import { useState } from "react";
import type { ReactNode } from "react";
import { SilhouetteCreator } from "@/features/explore/components/silhouette-creator";
import type { Dial } from "@/features/explore/lib/dial";
import { DIAL_STEPS, fromDial, toDial } from "@/features/explore/lib/dial";
import { SPACING } from "@/features/explore/lib/figures";
import type { ExploreFigure, Silhouette } from "@/features/explore/lib/figures";
import { GROUP_SPACING } from "@/features/explore/lib/groups";
import type { GroupAlignment, GroupOrder } from "@/features/explore/lib/groups";
import { DEPTH, LENS_POWER, LENS_SIZE } from "@/features/explore/lib/lens";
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
  /** The lens under the pointer: its radius in CSS px, and how much it grows the card at its centre; 0 turns it off. */
  lensSize: number;
  lensPower: number;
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
  lensSize: LENS_SIZE.initial,
  lensPower: LENS_POWER.initial,
};

interface Option<Value extends string> {
  value: Value;
  label: string;
}

const FIGURES: Array<Option<ExploreFigure>> = [
  { value: "circle", label: "Circle" },
  { value: "ellipse", label: "Ellipse" },
  { value: "square", label: "Square" },
  { value: "custom", label: "Custom" },
];

const SORTS: Array<Option<ExploreSort>> = [
  { value: "meaning", label: "Meaning" },
  { value: "color", label: "Color" },
  { value: "source", label: "Source" },
  { value: "kind", label: "Type" },
  { value: "month", label: "Month" },
  { value: "author", label: "Author" },
];

const ALIGNMENTS: Array<Option<GroupAlignment>> = [
  { value: "rings", label: "Rings" },
  { value: "grid", label: "Grid" },
  { value: "horizontal", label: "Horizontal" },
  { value: "vertical", label: "Vertical" },
];

const ORDERS: Array<Option<GroupOrder>> = [
  { value: "size", label: "Size" },
  { value: "title", label: "Title" },
];

type Panel = "settings" | "creator";

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset aria-label={label} className={styles.section}>
      {children}
    </fieldset>
  );
}

function Row({
  label,
  disabled,
  children,
}: {
  label: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={styles.row} data-disabled={disabled || undefined}>
      <span className={styles.label}>{label}</span>
      <div className={styles.control}>{children}</div>
    </div>
  );
}

function Choice<Value extends string>({
  label,
  items,
  value,
  disabled,
  onValueChange,
}: {
  label: string;
  items: Array<Option<Value>>;
  value: Value;
  disabled?: boolean;
  onValueChange: (value: Value) => void;
}) {
  return (
    <Select.Root
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const match = items.find((item) => item.value === next);
        if (match) onValueChange(match.value);
      }}
    >
      <Select.Trigger variant="field" width="full" aria-label={label}>
        <Select.Value />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner align="start" sideOffset={4}>
          <Select.Popup>
            <Select.Items items={items} />
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

/** A setting typed as a whole number from 0 to 100, or scrubbed by dragging its label sideways. */
function Amount({
  label,
  dial,
  value,
  disabled,
  onValueChange,
}: {
  label: string;
  dial: Dial;
  value: number;
  disabled?: boolean;
  onValueChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  return (
    <NumberField.Root
      value={draft ?? toDial(dial, value)}
      min={0}
      max={DIAL_STEPS}
      step={1}
      largeStep={10}
      disabled={disabled}
      onValueChange={(next) => {
        setDraft(next);
        if (next !== null) onValueChange(fromDial(dial, next));
      }}
      onValueCommitted={() => setDraft(null)}
    >
      <NumberField.Input
        aria-label={label}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </NumberField.Root>
  );
}

/**
 * Explore's one control, a round button in the map's bottom-right corner. Its panel sets Flat or 3D, then rows for the
 * shape, its spacing and depth, the lens under the pointer, what the Saves are grouped by and whether each group is its own figure, and how
 * separate groups are laid out, which comes first and how far apart. Every row always shows; one that can't apply yet,
 * like Depth while flat, is greyed out. Drawing a custom shape takes the panel
 * over until it's used or put back.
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
  const [panel, setPanel] = useState<Panel>("settings");
  /** The depth 3D comes back to after Flat. */
  const [lastDepth, setLastDepth] = useState(
    value.depth > 0 ? value.depth : DEPTH.initial,
  );
  const flat = value.depth <= 0;
  const byMeaning = value.sort === "meaning";
  const grouped = value.into === "many" && !byMeaning;

  return (
    <Popover.Root
      onOpenChange={(open: boolean) => {
        if (open) setPanel("settings");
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
          <IconSliders />
        </Button>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={12}>
          {panel === "creator" ? (
            <Popover.Popup
              className={styles.creator}
              aria-label="Shape Creator"
            >
              <Popover.Title className={styles.title}>
                Shape Creator
              </Popover.Title>
              <SilhouetteCreator
                initial={value.drawn}
                onBack={() => setPanel("settings")}
                onUse={(drawn) => {
                  onChange({ ...value, figure: "custom", drawn });
                  setPanel("settings");
                }}
              />
            </Popover.Popup>
          ) : (
            <Popover.Popup className={styles.panel} aria-label="Organize">
              <Section label="Style">
                <ToggleGroup
                  variant="pills"
                  aria-label="Style"
                  className={styles.styles}
                  value={[value.depth > 0 ? "3d" : "flat"]}
                  onValueChange={([next]) => {
                    if (next === "flat") onChange({ ...value, depth: 0 });
                    if (next === "3d") onChange({ ...value, depth: lastDepth });
                  }}
                >
                  <Toggle type="button" value="flat">
                    <IconSquare size={16} />
                    Flat
                  </Toggle>
                  <Toggle type="button" value="3d">
                    <IconLayers size={16} />
                    3D
                  </Toggle>
                </ToggleGroup>
              </Section>
              <Section label="Shape">
                <Row label="Shape">
                  {value.figure === "custom" ? (
                    <Tooltip
                      label={
                        value.drawn ? "Edit Custom Shape" : "Draw Custom Shape"
                      }
                    >
                      <Button
                        icon
                        variant="secondary"
                        size="sm"
                        className={styles.edit}
                        aria-label={
                          value.drawn
                            ? "Edit Custom Shape"
                            : "Draw Custom Shape"
                        }
                        onClick={() => setPanel("creator")}
                      >
                        <IconPencil />
                      </Button>
                    </Tooltip>
                  ) : null}
                  <Choice
                    label="Shape"
                    items={FIGURES}
                    value={value.figure}
                    onValueChange={(figure) => {
                      if (figure === "custom" && !value.drawn)
                        setPanel("creator");
                      else onChange({ ...value, figure });
                    }}
                  />
                </Row>
                <Row label="Spacing">
                  <Amount
                    label="Spacing"
                    dial={SPACING}
                    value={value.spacing}
                    onValueChange={(spacing) => onChange({ ...value, spacing })}
                  />
                </Row>
                <Row label="Depth" disabled={flat}>
                  <Amount
                    label="Depth"
                    dial={DEPTH}
                    value={flat ? lastDepth : value.depth}
                    disabled={flat}
                    onValueChange={(depth) => {
                      if (depth > 0) setLastDepth(depth);
                      onChange({ ...value, depth });
                    }}
                  />
                </Row>
              </Section>
              <Section label="Lens">
                <Row label="Lens Size" disabled={value.lensPower <= 0}>
                  <Amount
                    label="Lens Size"
                    dial={LENS_SIZE}
                    value={value.lensSize}
                    disabled={value.lensPower <= 0}
                    onValueChange={(lensSize) =>
                      onChange({ ...value, lensSize })
                    }
                  />
                </Row>
                <Row label="Lens Strength">
                  <Amount
                    label="Lens Strength"
                    dial={LENS_POWER}
                    value={value.lensPower}
                    onValueChange={(lensPower) =>
                      onChange({ ...value, lensPower })
                    }
                  />
                </Row>
              </Section>
              <Section label="Grouping">
                <Row label="Group By">
                  <Choice
                    label="Group By"
                    items={SORTS}
                    value={value.sort}
                    onValueChange={(sort) => onChange({ ...value, sort })}
                  />
                </Row>
                <Row label="Separate Groups" disabled={byMeaning}>
                  <Switch.Root
                    aria-label="Separate Groups"
                    checked={value.into === "many" && !byMeaning}
                    disabled={byMeaning}
                    onCheckedChange={(many) =>
                      onChange({ ...value, into: many ? "many" : "one" })
                    }
                  />
                </Row>
              </Section>
              <Section label="Groups">
                <h3
                  className={styles.title}
                  data-disabled={!grouped || undefined}
                >
                  Groups
                </h3>
                <Row label="Layout" disabled={!grouped}>
                  <Choice
                    label="Layout"
                    items={ALIGNMENTS}
                    value={value.align}
                    disabled={!grouped}
                    onValueChange={(align) => onChange({ ...value, align })}
                  />
                </Row>
                <Row label="Order By" disabled={!grouped}>
                  <Choice
                    label="Order By"
                    items={ORDERS}
                    value={value.order}
                    disabled={!grouped}
                    onValueChange={(order) => onChange({ ...value, order })}
                  />
                </Row>
                <Row label="Spacing" disabled={!grouped}>
                  <Amount
                    label="Group Spacing"
                    dial={GROUP_SPACING}
                    value={value.gap}
                    disabled={!grouped}
                    onValueChange={(gap) => onChange({ ...value, gap })}
                  />
                </Row>
              </Section>
            </Popover.Popup>
          )}
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
