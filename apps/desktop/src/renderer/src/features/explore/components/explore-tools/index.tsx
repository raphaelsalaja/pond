import {
  IconBarsFilter,
  IconDice,
  IconGroup,
  IconMap,
  IconShuffle,
} from "@pond/icons";
import { Button, Menu, Tooltip } from "@pond/ui";
import type { ExploreCommand } from "@/features/explore/lib/controls";
import type { ExploreFilter, ExploreLens } from "@/features/explore/lib/lenses";
import styles from "./styles.module.css";

/** How the map is laid out: by meaning, dealt out at random, or gathered along a lens. */
export type ExploreArrangementName = "map" | "shuffle" | ExploreLens;

const LENSES: ReadonlyArray<{ lens: ExploreLens; label: string }> = [
  { lens: "month", label: "Month" },
  { lens: "source", label: "Source" },
  { lens: "author", label: "Author" },
  { lens: "kind", label: "Kind" },
];

export interface FilterChoice {
  value: string;
  label: string;
  count: number;
}

/** What the Filter menu offers: the kinds and sources on the map, with how many Saves have each. */
export interface FilterChoices {
  kinds: Array<FilterChoice>;
  sources: Array<FilterChoice>;
}

export interface ExploreToolsProps {
  arrangement: ExploreArrangementName;
  filter: ExploreFilter;
  /** Kinds and sources on the map, or null until they've been read. */
  choices: FilterChoices | null;
  onGather: (lens: ExploreLens | null) => void;
  onFilter: (filter: ExploreFilter) => void;
  onCommand: (command: ExploreCommand) => void;
  /** Escape anywhere in the bar goes back to the map; returns whether it did. */
  onEscape: () => boolean;
}

function toggled(
  set: ReadonlySet<string>,
  value: string,
  on: boolean,
): Set<string> {
  const next = new Set(set);
  if (on) next.add(value);
  else next.delete(value);
  return next;
}

/** Explore's own controls, over the map's top-right corner. */
export function ExploreTools({
  arrangement,
  filter,
  choices,
  onGather,
  onFilter,
  onCommand,
  onEscape,
}: ExploreToolsProps) {
  const lens = LENSES.find((entry) => entry.lens === arrangement);
  const active = filter.kinds.size + filter.sources.size;
  return (
    <div
      className={styles.tools}
      role="toolbar"
      aria-label="Explore"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !onEscape()) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <Menu.Root>
        <Menu.Trigger size="sm" variant="secondary">
          <IconGroup />
          {lens ? `Gather by ${lens.label}` : "Gather by"}
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={8}>
            <Menu.Popup aria-label="Gather by">
              <Menu.List>
                <Menu.RadioGroup
                  value={lens?.lens ?? "meaning"}
                  onValueChange={(value: string) =>
                    onGather(
                      LENSES.find((entry) => entry.lens === value)?.lens ??
                        null,
                    )
                  }
                >
                  <Menu.RadioItem value="meaning" closeOnClick>
                    <Menu.ItemLabel>Meaning</Menu.ItemLabel>
                    <Menu.RadioItemIndicator />
                  </Menu.RadioItem>
                  {LENSES.map((entry) => (
                    <Menu.RadioItem
                      key={entry.lens}
                      value={entry.lens}
                      closeOnClick
                    >
                      <Menu.ItemLabel>{entry.label}</Menu.ItemLabel>
                      <Menu.RadioItemIndicator />
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Menu.List>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <Menu.Root>
        <Menu.Trigger size="sm" variant="secondary" disabled={!choices}>
          <IconBarsFilter />
          {active > 0 ? `Filter · ${active}` : "Filter"}
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={8}>
            <Menu.Popup aria-label="Filter">
              <Menu.List>
                {(
                  [
                    ["Kind", "kinds"],
                    ["Source", "sources"],
                  ] as const
                ).map(([title, key]) => (
                  <Menu.Group key={key}>
                    <Menu.GroupLabel>{title}</Menu.GroupLabel>
                    {(choices?.[key] ?? []).map((choice) => (
                      <Menu.CheckboxItem
                        key={choice.value}
                        closeOnClick={false}
                        checked={filter[key].has(choice.value)}
                        onCheckedChange={(on: boolean) =>
                          onFilter({
                            ...filter,
                            [key]: toggled(filter[key], choice.value, on),
                          })
                        }
                      >
                        <Menu.CheckboxItemIndicator reveal="active" />
                        <Menu.ItemLabel>{choice.label}</Menu.ItemLabel>
                        <Menu.SecondaryLabel>
                          {choice.count.toLocaleString()}
                        </Menu.SecondaryLabel>
                      </Menu.CheckboxItem>
                    ))}
                  </Menu.Group>
                ))}
                {active > 0 ? (
                  <>
                    <Menu.Separator />
                    <Menu.Item
                      onClick={() =>
                        onFilter({ kinds: new Set(), sources: new Set() })
                      }
                    >
                      <Menu.ItemLabel>Clear Filters</Menu.ItemLabel>
                    </Menu.Item>
                  </>
                ) : null}
              </Menu.List>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <Tooltip label="Random Jump">
        <Button
          size="sm"
          variant="secondary"
          aria-keyshortcuts="R"
          onClick={() => onCommand("random")}
        >
          <IconDice />
          Random Jump
        </Button>
      </Tooltip>
      <Tooltip label={arrangement === "shuffle" ? "Shuffle Again" : "Shuffle"}>
        <Button
          size="sm"
          variant="secondary"
          aria-keyshortcuts="S"
          onClick={() => onCommand("shuffle")}
        >
          <IconShuffle />
          Shuffle
        </Button>
      </Tooltip>
      {arrangement === "map" ? null : (
        <Tooltip label="Back to Map">
          <Button
            size="sm"
            variant="secondary"
            aria-keyshortcuts="Escape"
            onClick={() => onCommand("home")}
          >
            <IconMap />
            Back to Map
          </Button>
        </Tooltip>
      )}
    </div>
  );
}
