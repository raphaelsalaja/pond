import { TerminalError } from "./extractors/errors";

/** yt-dlp skipped a video over the Source's size limit. The stored error keeps that limit, so raising it makes the video worth trying again. */
export class OversizedVideoError extends TerminalError {
  constructor(saveId: string, limitMb: number) {
    super(
      `fetch-video-ytdlp: video is over the ${limitMb} MB size limit for ${saveId}`,
    );
  }
}

const STORED_LIMIT =
  /^OversizedVideoError: .* over the (\d+(?:\.\d+)?) MB size limit/;

/** The limit in MB that a task's stored `lastError` says its video was over, or null for any other error. */
export function skippedAtSizeLimit(lastError: string | null): number | null {
  const limit = lastError?.match(STORED_LIMIT)?.[1];
  return limit === undefined ? null : Number(limit);
}

/** Whether the limit now lets through more than the one that skipped the video. */
export function sizeLimitRaised(
  skippedAtMb: number,
  currentMb: number | null | undefined,
): boolean {
  return !currentMb || currentMb <= 0 || currentMb > skippedAtMb;
}
