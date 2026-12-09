import { IconXmark } from "@pond/icons";
import { Button, Tooltip } from "@pond/ui";
import styles from "./styles.module.css";

/**
 * The Saves a lasso caught, floating over the top of the map: how many there are, a way to gather just those, and a
 * way to let them go. Escape or a click on the empty map lets them go too.
 */
export function SelectionBar({
  count,
  onShowOnly,
  onClear,
}: {
  count: number;
  onShowOnly: () => void;
  onClear: () => void;
}) {
  return (
    <div className={styles.bar} role="toolbar" aria-label="Selection">
      <span className={styles.count} aria-live="polite">
        {count.toLocaleString()} Selected
      </span>
      <Button variant="secondary" size="sm" onClick={onShowOnly}>
        Show Only These
      </Button>
      <Tooltip label="Clear Selection">
        <Button
          icon
          variant="ghost"
          size="sm"

          aria-label="Clear Selection"
          onClick={onClear}
        >
          <IconXmark />
        </Button>
      </Tooltip>
    </div>
  );
}
