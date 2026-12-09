import type { Prefs } from "@pond/schema";
import log from "electron-log/renderer";
import { useEffect } from "react";
import { isNoteSave } from "@/features/saves";
import { noteDock } from "@/features/saves/navigation";
import { ensureSaves, pool } from "@/features/saves/pool";
import { loadPrefs, patchPrefsSection } from "@/shared/state/prefs";

type Remembered = Prefs["noteDock"];

/** Whether `id` still names a Note in this Library, loading it first if the pool hasn't. */
async function stillANote(id: string): Promise<boolean> {
  await ensureSaves([id]).catch((cause: unknown) =>
    log.warn("[pond note-dock] docked Note load failed", cause),
  );
  const save = pool.get(id);
  return save !== undefined && !save.deletedAt && isNoteSave(save);
}

/**
 * Brings back the Note this Library had docked, and the pane's width, then
 * remembers every change to either with the Library. A remembered Note that
 * is gone, or is no longer a Note, comes back as nothing docked.
 */
export function useNoteDockMemory(): void {
  useEffect(() => {
    let live = true;
    /** Changes the restore itself makes are not news to the Library. */
    let restoring = true;
    /** What the Library holds, so an unchanged value writes nothing. */
    let held: Remembered | null = null;

    const remember = () => {
      const next = { noteId: noteDock.get(), width: noteDock.width() };
      if (held?.noteId === next.noteId && held.width === next.width) return;
      held = next;
      void patchPrefsSection("noteDock", next);
    };

    const unsubscribe = noteDock.subscribe(() => {
      if (!restoring) remember();
    });

    const restore = async () => {
      const prefs = await loadPrefs();
      if (!live) return;
      held = prefs.noteDock;
      const { noteId, width } = prefs.noteDock;
      if (width !== null && noteDock.width() === null) {
        noteDock.setWidth(width);
      }
      if (noteId === null || noteDock.get() !== null) return;
      const restorable = await stillANote(noteId);
      if (live && restorable && noteDock.get() === null) {
        noteDock.dock(noteId);
      }
    };

    void restore().then(
      () => {
        if (!live) return;
        restoring = false;
        /** Writes what changed meanwhile, or forgets a Note that is gone. */
        remember();
      },
      (cause: unknown) => {
        restoring = false;
        log.warn("[pond note-dock] docked Note restore failed", cause);
      },
    );

    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
}
