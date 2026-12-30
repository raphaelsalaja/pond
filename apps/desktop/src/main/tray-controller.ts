import { outsideLibrary } from "./database/guest";

/** One menu bar icon: what a refresh builds, then puts on the icon. */
export interface TraySurface<Built> {
  build(): Promise<Built>;
  /** Shows what `build` made; returns whether Saves are still in flight. */
  apply(built: Built): boolean;
  destroy(): void;
}

interface TrayControllerDependencies<Options, Built> {
  create(options: Options): TraySurface<Built>;
  warn(message: string, error: Error): void;
  refreshDelayMs: number;
  busyPollMs: number;
}

/**
 * Owns the one tray that is showing, so every refresh reaches it and none
 * reaches a tray the menu bar icon setting has removed.
 */
export function createTrayController<Options, Built>(
  deps: TrayControllerDependencies<Options, Built>,
) {
  let current: TraySurface<Built> | null = null;
  let lastOptions: Options | null = null;
  let queued: NodeJS.Timeout | null = null;
  let busyPoll: NodeJS.Timeout | null = null;

  function clearTimers(): void {
    if (queued) clearTimeout(queued);
    if (busyPoll) clearTimeout(busyPoll);
    queued = null;
    busyPoll = null;
  }

  /** The icon shows whichever Library is open, so a refresh an edit asks for runs in none. */
  function refresh(): Promise<void> {
    return outsideLibrary(refreshNow);
  }

  async function refreshNow(): Promise<void> {
    const surface = current;
    if (!surface) return;
    try {
      const built = await surface.build();
      if (current !== surface) return;
      const busy = surface.apply(built);
      if (busyPoll) clearTimeout(busyPoll);
      busyPoll = busy
        ? setTimeout(() => {
            busyPoll = null;
            void refresh();
          }, deps.busyPollMs)
        : null;
    } catch (error) {
      deps.warn(
        "[pond tray] refresh failed",
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  async function show(options: Options): Promise<void> {
    lastOptions = options;
    if (current) return;
    current = outsideLibrary(() => deps.create(options));
    await refresh();
  }

  function hide(): void {
    const surface = current;
    if (!surface) return;
    current = null;
    clearTimers();
    surface.destroy();
  }

  return {
    show,
    isVisible: () => current !== null,
    async setVisible(visible: boolean): Promise<void> {
      if (!visible) return hide();
      if (lastOptions) await show(lastOptions);
    },
    /** Coalesces a burst of Library changes into one refresh; nothing is queued while the icon is off. */
    queueRefresh(): void {
      if (!current || queued) return;
      queued = setTimeout(() => {
        queued = null;
        void refresh();
      }, deps.refreshDelayMs);
    },
  };
}
