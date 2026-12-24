import { TEXT_SIZE_DEFAULT } from "@pond/schema/db";
import log from "electron-log/main.js";

type TextSizePrefs = { window: { textSize: number } };

function scale(value: number): string {
  return String(Number(value.toFixed(4)));
}

function textSizeCSS(textSize: number): string {
  const text = textSize / TEXT_SIZE_DEFAULT;
  const size = scale(text);
  return `:root { --ds-text-scale: ${size}; --ds-icon-scale: ${size}; --ds-text-row-scale: ${size}; }`;
}

/** CSS keeps text sizing independent from page zoom, so pointer and layout coordinates stay untouched. */
export function followTextSize(
  contents: {
    isDestroyed(): boolean;
    insertCSS(css: string): Promise<string>;
    removeInsertedCSS(key: string): Promise<void>;
    on(event: "did-finish-load", listener: () => void): void;
    once(event: "destroyed", listener: () => void): void;
  },
  prefs: {
    getPrefs(): Promise<TextSizePrefs>;
    subscribePrefs(listener: (prefs: TextSizePrefs) => void): () => void;
  },
): void {
  let inserted: { key: string; textSize: number } | null = null;
  let tail = Promise.resolve();
  const apply = ({ window: { textSize } }: TextSizePrefs) => {
    tail = tail
      .then(async () => {
        /** Every settings save lands here, including each window move. */
        if (contents.isDestroyed() || inserted?.textSize === textSize) return;
        const previous = inserted;
        const key = await contents.insertCSS(textSizeCSS(textSize));
        inserted = { key, textSize };
        /** The old rule goes last, so text never falls back to 100% in between. */
        if (previous && !contents.isDestroyed()) {
          await contents.removeInsertedCSS(previous.key);
        }
      })
      .catch((cause: unknown) => {
        log.warn("[pond text-size] applying text size failed", cause);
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
        log.warn("[pond text-size] reading text size failed", cause),
      );
  });
}
