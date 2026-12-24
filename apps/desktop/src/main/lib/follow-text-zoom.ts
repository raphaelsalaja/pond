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
  let inserted: { key: string; textZoom: number } | null = null;
  let tail = Promise.resolve();
  const apply = ({ window: { textZoom } }: ZoomPrefs) => {
    tail = tail
      .then(async () => {
        /** Every settings save lands here, including each window move. */
        if (contents.isDestroyed() || inserted?.textZoom === textZoom) return;
        const previous = inserted;
        const key = await contents.insertCSS(
          `:root { --ds-text-scale: ${textZoom / 100}; }`,
        );
        inserted = { key, textZoom };
        /** The old rule goes last, so text never falls back to 100% in between. */
        if (previous && !contents.isDestroyed()) {
          await contents.removeInsertedCSS(previous.key);
        }
      })
      .catch((cause: unknown) => {
        log.warn("[pond zoom] applying text zoom failed", cause);
      });
  };
  contents.once("destroyed", prefs.subscribePrefs(apply));
  contents.on("did-finish-load", () => {
    /** A new page starts without the inserted rule. */
    tail = tail.then(() => {
      inserted = null;
    });
    void prefs
      .getPrefs()
      .then(apply, (cause: unknown) =>
        log.warn("[pond zoom] reading text zoom failed", cause),
      );
  });
}
