import { Button, Progress, Shimmer } from "@pond/ui";
import { prefersReducedMotion } from "@pond/ui/shared/reduced-motion";
import type { LibrarySwitchEvent } from "@shared/library-switch-contracts";
import { useSelector } from "@tanstack/react-store";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cancelLibrarySwitch } from "@/features/library/lib/library-location";
import {
  dismissLibrarySwitch,
  librarySwitchStore,
  showLibrarySwitch,
} from "@/features/library/state/library-switch";
import defaultAppIcon from "@/generated/app-icon-previews/aqua.png";
import { BETWEEN, INSIDE_LAST, moveCamera } from "@/shared/lib/library-camera";
import type { CameraMove } from "@/shared/lib/library-camera";
import styles from "./styles.module.css";

/**
 * Zooms out of the open Library and slides to the next one while it opens. The window then reloads, and
 * the boot cover picks up from the same view. A cancelled or failed switch goes back the way it came.
 */
export function LibrarySwitchCover() {
  const state = useSelector(librarySwitchStore, (value) => value);
  /** Outlives the switch, so the card still has its content while the camera goes back. */
  const [shown, setShown] = useState<LibrarySwitchEvent | null>(null);
  if (state && state !== shown) setShown(state);

  const away = state !== null;
  const failed = state?.phase === "failed";
  const visible = shown !== null;
  const cardRef = useRef<HTMLDivElement>(null);
  const move = useRef<CameraMove | null>(null);

  useEffect(() => window.pond.onLibrarySwitch(showLibrarySwitch), []);

  useLayoutEffect(() => {
    const root = document.getElementById("root");
    const card = cardRef.current;
    if (!visible || !root || !card) return;
    document.documentElement.dataset.libraryZoom = "";
    root.inert = away;
    const current = moveCamera(
      [
        { element: root, slot: 0 },
        { element: card, slot: 1 },
      ],
      move.current?.view() ?? INSIDE_LAST,
      away ? BETWEEN : INSIDE_LAST,
      prefersReducedMotion(),
    );
    move.current = current;
    if (away) return;
    void current.finished.then(() => {
      if (move.current !== current) return;
      move.current = null;
      root.style.removeProperty("transform");
      delete document.documentElement.dataset.libraryZoom;
      setShown(null);
    });
  }, [away, visible]);

  useEffect(() => {
    if (!failed) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismissLibrarySwitch();
      }
    };
    /** Captured, because the open Library's own Escape shortcuts still listen behind the card. */
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [failed]);

  if (!shown) {
    return null;
  }

  const content = (
    <>
      <div className={styles.backdrop} aria-hidden="true" />
      <div className={styles.drag} aria-hidden="true" />
      <div ref={cardRef} className={styles.card}>
        <img
          className={styles.icon}
          src={shown.library.icon ?? defaultAppIcon}
          alt=""
          draggable={false}
        />
        <span id="library-switch-title" className={styles.title}>
          {shown.phase === "failed" ? (
            `Couldn't Open ${shown.library.name}`
          ) : (
            <Shimmer.Root tone="neutral">
              {`Opening ${shown.library.name}`}
            </Shimmer.Root>
          )}
        </span>
      </div>
      {away ? (
        <div className={styles.caption}>
          <CaptionContent state={state} />
        </div>
      ) : null}
    </>
  );

  return createPortal(
    failed ? (
      <div
        data-library-switch
        role="alertdialog"
        aria-labelledby="library-switch-title"
        aria-describedby="library-switch-detail"
      >
        {content}
      </div>
    ) : (
      <div data-library-switch role="status" aria-busy={away}>
        {content}
      </div>
    ),
    document.body,
  );
}

function CaptionContent({ state }: { state: LibrarySwitchEvent }) {
  if (state.phase === "failed") {
    return (
      <>
        <span id="library-switch-detail">{state.error}</span>
        <Button variant="secondary" autoFocus onClick={dismissLibrarySwitch}>
          Back to Library
        </Button>
      </>
    );
  }
  if (state.phase === "downloading") {
    return (
      <>
        <span>Waiting for iCloud Drive to download this library.</span>
        <Progress.Root
          className={styles.meter}
          value={state.downloaded}
          max={state.total}
        >
          <Progress.Track>
            <Progress.Indicator />
          </Progress.Track>
          <Progress.Label className={styles.label}>
            {`${state.downloaded.toLocaleString()} of ${state.total.toLocaleString()} files`}
          </Progress.Label>
        </Progress.Root>
        <Button variant="secondary" onClick={() => void cancelLibrarySwitch()}>
          Cancel
        </Button>
      </>
    );
  }
  return state.waiting === "transfer" ? (
    <span>Finishing an import or export in this library first.</span>
  ) : null;
}
