import log from "electron-log/renderer";
import { useEffect } from "react";
import { saveSplit } from "@/features/saves/navigation";
import { loadPrefs, patchPrefsSection } from "@/shared/state/prefs";

/**
 * Brings back the split's layout and the viewer pane's width, then remembers
 * every change to either. Both belong to the app, not the Library, so every
 * Library opens Saves the same way.
 */
export function useSaveSplitMemory(): void {
  useEffect(() => {
    let live = true;
    /** Changes the restore itself makes are not news to the app. */
    let restoring = true;
    /** A toggle or drag before the restore lands wins over what was stored. */
    let changedEarly = false;

    const remember = () =>
      void patchPrefsSection("viewer", {
        splitLayout: saveSplit.layout(),
        splitWidth: saveSplit.width(),
      });

    const unsubscribe = saveSplit.subscribe(() => {
      if (restoring) changedEarly = true;
      else remember();
    });

    loadPrefs().then(
      ({ viewer }) => {
        if (!live) return;
        if (changedEarly) {
          restoring = false;
          remember();
          return;
        }
        saveSplit.setLayout(viewer.splitLayout);
        saveSplit.setWidth(viewer.splitWidth);
        restoring = false;
      },
      (cause: unknown) => {
        restoring = false;
        log.warn("[pond save-split] split restore failed", cause);
      },
    );

    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
}
