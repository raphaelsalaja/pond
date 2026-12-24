import log from "electron-log/main.js";

type ZoomPrefs = { window: { textZoom: number } };

/** CSS keeps text sizing independent from page zoom, so pointer and layout coordinates stay untouched. */
export function followTextZoom(
  contents: {
    isDestroyed(): boolean;
    insertCSS(css: string): Promise<string>;
    removeInsertedCSS(key: string): Promise<void>;
    on(event: "did-finish-load", listener: () => void): void;
    once(event: "destroyed", listener: () => void): void;
  },
  prefs: {
    getPrefs(): Promise<ZoomPrefs>;
    subscribePrefs(listener: (prefs: ZoomPrefs) => void): () => void;
  },
): void {
  let inserted: string | null = null;
  let tail = Promise.resolve();
  const apply = (next: ZoomPrefs) => {
    tail = tail
      .then(async () => {
        if (contents.isDestroyed()) return;
        if (inserted) {
          const previous = inserted;
          inserted = null;
          await contents.removeInsertedCSS(previous).catch(() => {});
        }
        if (contents.isDestroyed()) return;
        inserted = await contents.insertCSS(
          `:root { --ds-text-scale: ${next.window.textZoom / 100}; }`,
        );
      })
      .catch((cause: unknown) => {
        log.warn("[pond zoom] applying text zoom failed", cause);
      });
  };
  contents.once("destroyed", prefs.subscribePrefs(apply));
  contents.on("did-finish-load", () => {
    void prefs
      .getPrefs()
      .then(apply, (cause: unknown) =>
        log.warn("[pond zoom] reading text zoom failed", cause),
      );
  });
}
