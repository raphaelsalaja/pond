import { useEffect, useState } from "react";
import { sendMessage } from "@/utils/messaging";
import type { LibraryTargets } from "@/utils/messaging";
import { OFFLINE } from "@/utils/probe";
import type { ProbeResult } from "@/utils/probe";

const RETRY_MS = 1000;

async function readTargets(
  current: LibraryTargets,
): Promise<LibraryTargets | null> {
  const result = await sendMessage("probe", undefined).catch(
    (): ProbeResult => OFFLINE,
  );
  if (result.state === "offline") {
    return { ...current, unreachable: result.reason };
  }
  return sendMessage("libraryTargets", undefined).catch(() => null);
}

/** The targets a window opened with, read again until Pond answers if it was closed. */
export function useLibraryTargets(opened: LibraryTargets): LibraryTargets {
  const [latest, setLatest] = useState({ opened, library: opened });
  const library = latest.opened === opened ? latest.library : opened;
  const connected = library.unreachable === null;

  useEffect(() => {
    if (connected) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const retry = async () => {
      const next = await readTargets(opened);
      if (stopped) return;
      if (next) setLatest({ opened, library: next });
      if (next?.unreachable !== null) {
        timer = setTimeout(() => void retry(), RETRY_MS);
      }
    };
    timer = setTimeout(() => void retry(), RETRY_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [connected, opened]);

  return library;
}
