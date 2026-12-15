import { Button, Empty, Progress, Shimmer } from "@pond/ui";
import { useSelector } from "@tanstack/react-store";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { cancelLibrarySwitch } from "@/features/library/lib/library-location";
import {
  dismissLibrarySwitch,
  librarySwitchStore,
  showLibrarySwitch,
} from "@/features/library/state/library-switch";
import defaultAppIcon from "@/generated/app-icon-previews/aqua.png";
import styles from "./styles.module.css";

export function LibrarySwitchCover() {
  const state = useSelector(librarySwitchStore, (value) => value);
  const failed = state?.phase === "failed";

  useEffect(() => window.pond.onLibrarySwitch(showLibrarySwitch), []);

  useEffect(() => {
    if (!failed) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissLibrarySwitch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [failed]);

  if (!state) {
    return null;
  }

  const content = (
    <>
      <div className={styles.drag} aria-hidden="true" />
      <Empty.Root className={styles.empty}>
        <Empty.Media className={styles.media}>
          <img
            className={styles.icon}
            src={state.library.icon ?? defaultAppIcon}
            alt=""
            draggable={false}
          />
        </Empty.Media>
        <Empty.Title id="library-switch-title">
          {failed ? (
            `Couldn't Open ${state.library.name}`
          ) : (
            <Shimmer.Root tone="neutral">
              {`Opening ${state.library.name}`}
            </Shimmer.Root>
          )}
        </Empty.Title>
        {state.phase === "failed" ? (
          <Empty.Description id="library-switch-detail">
            {state.error}
          </Empty.Description>
        ) : state.phase === "downloading" ? (
          <>
            <Empty.Description id="library-switch-detail">
              Waiting for iCloud Drive to download this library.
            </Empty.Description>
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
          </>
        ) : state.waiting === "transfer" ? (
          <Empty.Description id="library-switch-detail">
            Finishing an import or export in this library first.
          </Empty.Description>
        ) : null}
        {failed ? (
          <Empty.Action>
            <Button
              variant="secondary"
              autoFocus
              onClick={dismissLibrarySwitch}
            >
              Back to Library
            </Button>
          </Empty.Action>
        ) : state.phase === "downloading" ? (
          <Empty.Action>
            <Button
              variant="secondary"
              onClick={() => void cancelLibrarySwitch()}
            >
              Cancel
            </Button>
          </Empty.Action>
        ) : null}
      </Empty.Root>
    </>
  );

  return createPortal(
    failed ? (
      <div
        className={styles.cover}
        data-failed
        role="alertdialog"
        aria-labelledby="library-switch-title"
        aria-describedby="library-switch-detail"
      >
        {content}
      </div>
    ) : (
      <div className={styles.cover} role="status" aria-busy="true">
        {content}
      </div>
    ),
    document.body,
  );
}
