import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";
import { z } from "zod";
import { libraryChrome } from "@/features/library/state/library-chrome";
import { openSave, showInspectorView } from "@/features/saves";
import { ensureSaves } from "@/features/saves/pool";
import { getAppHistory } from "@/shared/lib/app-router";
import { errorCopy } from "@/shared/lib/error-copy";
import { libraryScopedKey } from "@/shared/lib/library-scope";
import { currentRouteMeta } from "@/shared/lib/route-meta";
import { notify } from "@/shared/lib/toast";

const SHOWN_KEY = "pond:rediscovered";
const SHOWN_LIMIT = 500;
const ShownSchema = z.array(z.string()).catch([]);

interface RediscoverState {
  open: boolean;
  saveId: string | null;
}

const store = new Store<RediscoverState>({ open: false, saveId: null });

let request = 0;

/** Saves shown on this computer, oldest first. */
function shownIds(): Array<string> {
  try {
    return ShownSchema.parse(
      JSON.parse(localStorage.getItem(libraryScopedKey(SHOWN_KEY)) ?? "[]"),
    );
  } catch {
    return [];
  }
}

function rememberShown(id: string): void {
  const ids = [...shownIds().filter((shown) => shown !== id), id];
  try {
    localStorage.setItem(
      libraryScopedKey(SHOWN_KEY),
      JSON.stringify(ids.slice(-SHOWN_LIMIT)),
    );
  } catch {
    /** Storage can be full or blocked; a Save may then come back sooner. */
  }
}

export const rediscover = {
  /** Opens the overlay with an older Save, or swaps the one it shows. */
  async show(): Promise<void> {
    const current = ++request;
    const { open, saveId } = store.state;
    try {
      const { id } = await window.pond.query("saves.rediscover", {
        recentIds: shownIds(),
      });
      if (id) await ensureSaves([id]);
      if (current !== request) return;
      if (!id) {
        notify({
          id: "rediscover",
          title: "Nothing to rediscover yet",
          description: "Saves can show up here after 30 days.",
        });
        return;
      }
      if (open && id === saveId) {
        notify({ id: "rediscover", title: "No other older Saves yet" });
        return;
      }
      rememberShown(id);
      store.setState(() => ({ open: true, saveId: id }));
    } catch (cause) {
      notify({
        id: "rediscover",
        title: "Couldn't find an older Save",
        description: errorCopy(cause, "Try again."),
      });
    }
  },
  /** Keeps the Save, so the overlay still shows it while it fades out. */
  close(): void {
    request++;
    store.setState((state) => ({ ...state, open: false }));
  },
  /** Opens the shown Save with Details on Related; a page without a Details column hands over to the Library. */
  openRelated(id: string): void {
    rediscover.close();
    if (currentRouteMeta()?.details === null) getAppHistory()?.push("/");
    showInspectorView("related");
    libraryChrome.setDetailsOpen(true);
    openSave(id);
  },
};

export function useRediscover(): RediscoverState {
  return useSelector(store, (state) => state);
}
