import log from "electron-log/renderer";
import { patchSaveDetail, pool } from "@/features/saves/state/pool";

/** List rows carry a transcript's stamp but not its text, so Details reads the text for the Save it shows. */
export async function ensureTranscript(id: string): Promise<void> {
  const stamp = pool.get(id)?.transcriptModel;
  if (!stamp || pool.get(id)?.transcript) return;
  try {
    const { transcript } = await window.pond.query("saves.transcript", { id });
    const current = pool.get(id);
    /** A transcript written or cleared while this was read is newer. */
    if (!transcript || current?.transcriptModel !== stamp) return;
    if (!current.transcript) patchSaveDetail(id, { transcript });
  } catch (error) {
    log.warn("[pond detail] transcript failed to load", error);
  }
}
