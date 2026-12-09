import { Button, Dialog } from "@pond/ui";
import { useCallback, useRef, useState } from "react";
import { PreviewBar } from "@/features/library/components/hover-preview/title-bar";
import { rediscover, useRediscover } from "@/features/library/state/rediscover";
import {
  CardThumb,
  controlKeepsKey,
  displayTitleForSave,
  isTextOnlySave,
  MediaViewer,
  openSave,
  StoredFileViewer,
  storedFileViewerKind,
} from "@/features/saves";
import type { ViewerNav, ViewerPosition } from "@/features/saves";
import { pickPrimaryFile } from "@/features/saves/media";
import { useSave } from "@/features/saves/pool";
import { openExplore } from "@/shared/lib/open-explore";
import { RediscoverFiling } from "./filing";
import styles from "./styles.module.css";

function openFull(id: string): void {
  rediscover.close();
  openSave(id);
}

/** One older Save at a time. The popup keeps its size, so Show Another stays under the pointer. */
export function RediscoverDialog() {
  const { open, saveId } = useRediscover();
  const save = useSave(saveId);
  const nextRef = useRef<HTMLButtonElement>(null);
  const viewerNav = useRef<ViewerNav | null>(null);
  const [slide, setSlide] = useState<{
    saveId: string | null;
    position: ViewerPosition | null;
  }>({ saveId: null, position: null });
  const onPositionChange = useCallback(
    (position: ViewerPosition | null) => setSlide({ saveId, position }),
    [saveId],
  );

  if (!save) return null;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) rediscover.close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup
          className={styles.popup}
          initialFocus={nextRef}
          aria-label="Rediscover"
          onKeyDown={(event) => {
            /** Base UI stops arrow keys at the popup, so they'd never reach the viewer. */
            if (!controlKeepsKey(event.nativeEvent)) {
              event.preventBaseUIHandler();
            }
          }}
        >
          <PreviewBar.Bar
            title={displayTitleForSave(save)}
            position={slide.saveId === save.id ? slide.position : null}
            onClose={() => rediscover.close()}
            onStep={(delta) => viewerNav.current?.step(delta)}
            onExpand={() => openFull(save.id)}
          >
            <RediscoverFiling save={save} home={nextRef} />
            <Button
              ref={nextRef}
              size="sm"
              variant="secondary"
              onClick={() => void rediscover.show()}
            >
              Show Another
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => rediscover.openRelated(save.id)}
            >
              Related
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                rediscover.close();
                openExplore(undefined, { saveId: save.id });
              }}
            >
              Show in Explore
            </Button>
          </PreviewBar.Bar>
          <div key={save.id} className={styles.viewer}>
            <Viewer
              save={save}
              navRef={viewerNav}
              onNavigate={openFull}
              onPositionChange={onPositionChange}
            />
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Viewer({
  save,
  ...media
}: Pick<
  React.ComponentProps<typeof MediaViewer>,
  "save" | "navRef" | "onNavigate" | "onPositionChange"
>) {
  const file = pickPrimaryFile(save);
  if (file && storedFileViewerKind(file)) {
    return <StoredFileViewer save={save} file={file} showControls={false} />;
  }
  if (!file || isTextOnlySave(save)) return <CardThumb save={save} />;
  return <MediaViewer save={save} showControls={false} {...media} />;
}
