import { IconArrowsExpandDiagonal, IconXmark } from "@pond/icons";
import { Button, Tooltip } from "@pond/ui";
import log from "electron-log/renderer";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "@/features/explore/lib/controls";
import type { ScreenRect } from "@/features/explore/lib/scene";
import {
  displayTitleForSave,
  isNoteSave,
  MediaViewer,
  openSave,
  StoredFileViewer,
  storedFileViewerKind,
} from "@/features/saves";
import { pickPrimaryFile } from "@/features/saves/media";
import { ensureSaves, useSave } from "@/features/saves/pool";
import styles from "./styles.module.css";

/** Notes render with the editor's typography, which only loads when a Note is previewed. */
const NotePreview = lazy(() =>
  import("@/features/saves/viewers").then((module) => ({
    default: module.NotePreview,
  })),
);

/** `--ds-duration-emphasized` on `--ds-easing-decelerate`, matching the rest of the app's open motion. */
const GROW = { duration: 250, easing: "cubic-bezier(0.165, 0.84, 0.44, 1)" };

/** The transform that draws `rect` where `from` is, so the card can grow out of its place on the map and shrink back. */
function from(rect: ScreenRect, origin: ScreenRect): string {
  const sx = origin.width / Math.max(1, rect.width);
  const sy = origin.height / Math.max(1, rect.height);
  return `translate(${origin.left - rect.left}px, ${origin.top - rect.top}px) scale(${sx}, ${sy})`;
}

export interface FocusCardProps {
  saveId: string;
  /** Where the card is on the map, and where it grows to. */
  origin: ScreenRect;
  rect: ScreenRect;
  /** Set while closing: the card shrinks back to `origin`, then `onClosed` runs. */
  closing: boolean;
  onClose: () => void;
  onClosed: () => void;
}

/**
 * A Save previewed where it sits on the map: the card grows in place over a dimmed map, with the same viewer Quick
 * Preview uses, and shrinks back on close. Escape or a click on the map closes it.
 */
export function FocusCard({
  saveId,
  origin,
  rect,
  closing,
  onClose,
  onClosed,
}: FocusCardProps) {
  const save = useSave(saveId);
  const cardRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void ensureSaves([saveId]).catch((cause: unknown) => {
      log.warn("[pond explore] couldn't load the focused Save", cause);
    });
  }, [saveId]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const scrim = scrimRef.current;
    if (!card || !scrim) return;
    if (!closing) card.focus({ preventScroll: true });
    const reduced = prefersReducedMotion();
    if (reduced) {
      if (closing) onClosed();
      return;
    }
    const grow = [{ transform: from(rect, origin) }, { transform: "none" }];
    const fade = [{ opacity: 0 }, { opacity: 1 }];
    const options = {
      ...GROW,
      fill: "both" as const,
      direction: closing ? ("reverse" as const) : ("normal" as const),
    };
    const growing = card.animate(grow, options);
    scrim.animate(fade, options);
    if (closing) {
      growing.finished.then(onClosed, onClosed);
    }
    return () => growing.cancel();
  }, [closing, origin, rect, onClosed]);

  const title = save ? displayTitleForSave(save) : "Save";
  const file = save ? pickPrimaryFile(save) : null;
  const storedFile = file && storedFileViewerKind(file) ? file : null;

  return (
    <>
      <div
        ref={scrimRef}
        className={styles.scrim}
        aria-hidden
        onPointerDown={(event) => {
          event.preventDefault();
          onClose();
        }}
        onWheel={(event) => event.preventDefault()}
      />
      <div
        ref={cardRef}
        role="dialog"
        aria-label={title}
        tabIndex={-1}
        className={styles.card}
        data-explore-focus=""
        style={{
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
      >
        <div className={styles.bar}>
          <span className={styles.title}>{title}</span>
          <Tooltip label="Open">
            <Button
              icon
              size="sm"
              variant="ghost"
              aria-label="Open Save"
              onClick={() => openSave(saveId)}
            >
              <IconArrowsExpandDiagonal />
            </Button>
          </Tooltip>
          <Tooltip label="Close">
            <Button
              icon
              size="sm"
              variant="ghost"
              aria-label="Close Preview"
              onClick={onClose}
            >
              <IconXmark />
            </Button>
          </Tooltip>
        </div>
        <div className={styles.viewer}>
          {save ? (
            isNoteSave(save) ? (
              <Suspense fallback={null}>
                <NotePreview key={save.id} save={save} />
              </Suspense>
            ) : storedFile ? (
              <StoredFileViewer
                save={save}
                file={storedFile}
                showControls={false}
              />
            ) : (
              <MediaViewer key={save.id} save={save} showControls={false} />
            )
          ) : null}
        </div>
      </div>
    </>
  );
}
