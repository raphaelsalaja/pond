import { Settings } from "@pond/ui";
import type { CSSProperties } from "react";
import { IS_MAC } from "@/shared/lib/platform";
import { usePrefs } from "@/shared/state/prefs";
import styles from "./styles.module.css";

const TILES = [
  { id: "dune", ratio: "4 / 5" },
  { id: "kelp", ratio: "1 / 1" },
  { id: "reef", ratio: "3 / 4" },
  { id: "tide", ratio: "4 / 3" },
  { id: "foam", ratio: "1 / 1" },
  { id: "salt", ratio: "5 / 4" },
] as const;

interface PreviewStyle extends CSSProperties {
  "--preview-roundness": string;
  "--preview-optical-size": string;
  "--preview-tint": string;
}

/**
 * A sample window that follows Tint, Roundness and Optical Size as you drag them. It reads the same
 * prefs the sliders write and applies them the way the theme applier and the window shell do, so it
 * matches the app without waiting for anything to be saved elsewhere. Decorative: the sliders above
 * already say every value.
 */
export function AppearancePreview() {
  const [preferences] = usePrefs("preferences");
  const [windowPrefs] = usePrefs("window");
  const style: PreviewStyle = {
    "--preview-roundness": String(preferences.fontRoundness),
    "--preview-optical-size": String(preferences.fontOpticalSize),
    "--preview-tint": `${windowPrefs.translucentTint}%`,
  };

  return (
    <Settings.List>
      <div
        className={styles.preview}
        style={style}
        data-optical-size={
          preferences.fontOpticalSizeAuto ? undefined : "fixed"
        }
        data-translucent={IS_MAC && windowPrefs.translucent ? "" : undefined}
        aria-hidden
      >
        <div className={styles.window}>
          <div className={styles.sidebar}>
            <span className={styles.heading}>Library</span>
            <span className={styles.row} data-active>
              All Saves
            </span>
            <span className={styles.row}>Inbox</span>
            <span className={styles.row}>Moodboards</span>
          </div>
          <div className={styles.content}>
            <div className={styles.card}>
              <span className={styles.title}>Tide Pools</span>
              <span className={styles.body}>
                Quiet water, sharp edges, and the shapes left behind.
              </span>
            </div>
            <div className={styles.grid}>
              {TILES.map((tile) => (
                <span
                  key={tile.id}
                  className={styles.tile}
                  data-tile={tile.id}
                  style={{ aspectRatio: tile.ratio }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </Settings.List>
  );
}
