import { readFile, writeFile } from "node:fs/promises";
import log from "electron-log/main.js";
import { z } from "zod";

const RETRY_AFTER_MS = 30 * 24 * 60 * 60_000;

/** When each URL last answered without a usable icon. */
const StoredMisses = z.record(z.string(), z.number());

/** Icon URLs that answered without a usable icon in the last 30 days, so a launch doesn't ask for them again. */
export interface SourceIconMisses {
  has: (url: string) => boolean;
  add: (url: string) => void;
  save: () => Promise<void>;
}

async function readStored(file: string): Promise<Map<string, number>> {
  try {
    const stored = StoredMisses.parse(JSON.parse(await readFile(file, "utf8")));
    return new Map(Object.entries(stored));
  } catch {
    return new Map();
  }
}

export async function openSourceIconMisses(
  file: string,
): Promise<SourceIconMisses> {
  const now = Date.now();
  const misses = await readStored(file);
  let changed = false;
  for (const [url, at] of misses) {
    /** A time ahead of the clock would otherwise outlast its 30 days. */
    if (at > now || now - at >= RETRY_AFTER_MS) {
      misses.delete(url);
      changed = true;
    }
  }

  return {
    has: (url) => misses.has(url),
    add: (url) => {
      /** A sign-in page on public Wi-Fi can answer for an `http` site. */
      if (!url.startsWith("https://")) return;
      misses.set(url, now);
      changed = true;
    },
    save: async () => {
      if (!changed) return;
      await writeFile(
        file,
        JSON.stringify(Object.fromEntries(misses)),
        "utf8",
      ).catch((cause: unknown) =>
        log.warn("[pond source-icon-backfill] misses write failed", cause),
      );
    },
  };
}
