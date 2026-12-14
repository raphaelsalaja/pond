import { IconBlockquote, IconScissors, IconScissorsOpen } from "@pond/icons";
import { useState } from "react";
import { ViewerHud } from "@/features/saves/components/viewers/hud";

/** A span of a recording, in seconds. */
export type ClipRange = [number, number];

/** Spans shorter than this are taken for a slip and dropped. */
const SHORTEST_CLIP = 0.1;

/** What marking at `time` does: the first mark starts a clip, the second ends it. */
export interface ClipMarkStep {
  pending: number | null;
  range: ClipRange | null;
}

export function markClip(pending: number | null, time: number): ClipMarkStep {
  if (pending === null) return { pending: time, range: null };
  const start = Math.min(pending, time);
  const end = Math.max(pending, time);
  return {
    pending: null,
    range: end - start >= SHORTEST_CLIP ? [start, end] : null,
  };
}

/**
 * Marks a clip of a recording at the playhead, twice, and keeps the marked
 * clip as an Excerpt.
 */
export function ClipTools({
  range,
  now,
  onRange,
  onMake,
}: {
  range: ClipRange | null;
  /** Where the playhead is now, in seconds. */
  now: () => number;
  onRange: (range: ClipRange) => void;
  onMake: (range: ClipRange) => void;
}) {
  const [pending, setPending] = useState<number | null>(null);
  return (
    <>
      <ViewerHud.Tool
        label={pending === null ? "Mark Clip Start" : "Mark Clip End"}
        pressed={pending !== null}
        onClick={() => {
          const step = markClip(pending, now());
          setPending(step.pending);
          if (step.range) onRange(step.range);
        }}
      >
        {pending === null ? <IconScissors /> : <IconScissorsOpen />}
      </ViewerHud.Tool>
      <ViewerHud.Tool
        label="Make Excerpt"
        disabled={!range}
        onClick={() => {
          if (range) onMake(range);
        }}
      >
        <IconBlockquote />
      </ViewerHud.Tool>
    </>
  );
}
