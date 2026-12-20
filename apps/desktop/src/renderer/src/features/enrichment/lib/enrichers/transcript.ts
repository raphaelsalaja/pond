import { AGENT_DERIVED_MODEL_PREFIX } from "@shared/derived-text";
import log from "electron-log/renderer";
import {
  buildPondUrl,
  deriveTypeKind,
  pickPrimaryFile,
} from "@/features/saves/media";
import type { Save } from "@/features/saves/types";
import type { Enricher } from "../types";
import {
  MAX_TRANSCRIPT_BYTES,
  transcribeAudio,
  whisperModelVersion,
} from "../whisper";

const CAPTIONS_TRANSCRIPT_MODEL = "captions";

function isAudioVisual(save: Save): boolean {
  const file = pickPrimaryFile(save);
  const kind = deriveTypeKind(file, save);
  return kind === "video" || kind === "audio";
}

function skipped(model: string) {
  const fields = { transcript: null, transcriptModel: model };
  return { derived: fields, optimistic: fields };
}

export const transcriptEnricher: Enricher = {
  id: "transcript",
  enabled: (prefs) => prefs?.ai?.enableTranscript === true,
  eligible(save: Save) {
    if (save.status !== "complete" || save.deletedAt !== null) {
      return false;
    }
    if (save.transcriptModel?.startsWith(AGENT_DERIVED_MODEL_PREFIX))
      return false;
    if (!isAudioVisual(save)) {
      return false;
    }
    /** Captions from the site are a better transcript than on-device speech recognition. */
    if (save.transcriptModel === CAPTIONS_TRANSCRIPT_MODEL) return false;
    return save.transcriptModel !== whisperModelVersion();
  },
  async run(save: Save) {
    const model = whisperModelVersion();
    const file = pickPrimaryFile(save);
    const url = file ? buildPondUrl(save.id, file) : null;
    if (!url) {
      return skipped(model);
    }
    if (file !== null && file.size > MAX_TRANSCRIPT_BYTES) {
      return skipped(model);
    }
    try {
      const transcript = await transcribeAudio(url);
      const fields = { transcript: transcript || null, transcriptModel: model };
      return { derived: fields, optimistic: fields };
    } catch (error) {
      log.warn(`[enrichment] transcript failed for ${save.id}`, error);
      return skipped(model);
    }
  },
};
