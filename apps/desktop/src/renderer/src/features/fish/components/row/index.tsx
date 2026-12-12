import { IconCircleWarning, IconDots } from "@pond/icons";
import { Badge, Menu, Sidebar } from "@pond/ui";
import type { FishSummary } from "@shared/fish-contracts";
import {
  SpecContextMenu,
  SpecMenu,
} from "@/shared/components/spec-context-menu";
import { IS_MAC } from "@/shared/lib/platform";
import { fishItems, fishSelectionItems } from "../../lib/menu";
import { rowPreview, rowTime, rowTimestamp } from "../../lib/row";
import type { SelectKeys } from "../../lib/selection";
import { useNow } from "../../lib/use-now";
import { fish as fishStore } from "../../state/fish";
import { fishSelection, useFishSelected } from "../../state/selection";
import { FishMark, fishMood } from "../mark";
import type { FishDragProps } from "../sortable";
import styles from "./styles.module.css";

/** Mirrors Library: Cmd toggles on macOS, Ctrl elsewhere. */
function selectKeys(event: React.MouseEvent): SelectKeys {
  return {
    toggle: IS_MAC ? event.metaKey : event.ctrlKey,
    range: event.shiftKey,
  };
}

export function FishRow({
  fish,
  active,
  dragProps,
  onSelect,
  bare = false,
}: {
  fish: FishSummary;
  active: boolean;
  dragProps?: FishDragProps;
  /** Shows only the fish and its name, as when it is being dragged. */
  bare?: boolean;
  /** Applies a click to the selection; returns true when the fish should open. */
  onSelect?: (keys: SelectKeys) => boolean;
}) {
  const selected = useFishSelected(fish.id);
  /** A right-click inside a selection of more than one acts on all of it. */
  const items = () => {
    const ids = fishSelection.ids();
    if (ids.length > 1 && ids.includes(fish.id)) {
      return fishSelectionItems(ids.flatMap((id) => fishStore.find(id) ?? []));
    }
    return fishItems(fish);
  };
  const mood = fishMood(fish);
  const preview = rowPreview(fish);
  const at = fish.activity ? null : rowTimestamp(fish);
  const now = useNow();

  return (
    <SpecContextMenu
      search
      searchLabel="Search Fish operations"
      buildItems={items}
    >
      <div className={styles.row} data-hover-row="" data-fish-row="">
        <Sidebar.Item
          {...dragProps}
          size="lg"
          className={styles.item}
          data-status={active ? "active" : undefined}
          data-selected={selected || undefined}
          aria-current={active ? "page" : undefined}
          aria-label={fish.name}
          aria-description={preview.text}
          onClick={(event) => {
            if (onSelect && !onSelect(selectKeys(event))) return;
            fishStore.open(fish.id);
          }}
          onDoubleClick={() => fishStore.startEditing(fish.id)}
        >
          <Sidebar.Icon className={styles.icon}>
            <FishMark
              color={fish.color}
              species={fish.species}
              activity={fish.activity}
              mood={mood}
              size={36}
            />
            {mood === "worried" ? (
              <span className={styles.status}>
                <IconCircleWarning className={styles.failed} size={12} />
              </span>
            ) : null}
            {mood === "pleased" ? (
              <span className={styles.status}>
                <Badge.Dot tone="accent" />
              </span>
            ) : null}
          </Sidebar.Icon>
          {bare ? (
            <span className={styles.line}>
              <Sidebar.ItemLabel>{fish.name}</Sidebar.ItemLabel>
            </span>
          ) : (
            <Sidebar.ItemText>
              <span className={styles.line}>
                <Sidebar.ItemLabel>{fish.name}</Sidebar.ItemLabel>
                {at ? (
                  <time
                    className={styles.time}
                    dateTime={new Date(at).toISOString()}
                  >
                    {rowTime(at, now)}
                  </time>
                ) : null}
              </span>
              <Sidebar.ItemDetail
                className={styles.preview}
                data-tone={preview.tone}
              >
                {preview.text}
              </Sidebar.ItemDetail>
            </Sidebar.ItemText>
          )}
        </Sidebar.Item>
        <SpecMenu
          search
          searchLabel="Search Fish operations"
          align="end"
          buildItems={items}
        >
          <Menu.Trigger
            icon
            size="xs"
            variant="text"
            className={styles.more}
            aria-label={`More Actions for ${fish.name}`}
            tabIndex={-1}
          >
            <IconDots size={12} />
          </Menu.Trigger>
        </SpecMenu>
      </div>
    </SpecContextMenu>
  );
}
