import type { ReactNode } from "react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { prefersReducedMotion } from "@/features/explore/lib/controls";
import type { ScreenRect } from "@/features/explore/lib/scene";
import { readCard } from "@/features/explore/lib/thumbnails";
import { MediaViewer } from "@/features/saves";
import type { Save } from "@/features/saves/types";
import { isEditableTarget } from "@/shared/lib/editable-target";
import styles from "./styles.module.css";

/** The floating Details pane's width, and the room kept round it and the picture. */
const PANE = 360;
const EDGE = 16;
const GAP = 40;
/** How long the picture takes to fly from its card to its place, and back. */
const FLY_MS = 420;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

export interface OpenCard {
  id: string;
  /** Where the card's picture was on screen when it was clicked, and its width over height. */
  from: ScreenRect;
  aspect: number;
}

/** The picture's place in a `width` × `height` view: as large as fits left of the Details pane. */
function place(aspect: number, width: number, height: number): ScreenRect {
  const roomW = Math.max(160, width - PANE - EDGE * 2 - GAP * 2);
  const roomH = Math.max(160, height - GAP * 2);
  const w = Math.min(roomW, roomH * aspect);
  const h = w / aspect;
  return {
    left: GAP + (roomW - w) / 2,
    top: GAP + (roomH - h) / 2,
    width: w,
    height: h,
  };
}

/** The transform that draws a box at `target` where `from` is. */
function flight(from: ScreenRect, target: ScreenRect): string {
  const sx = from.width / target.width;
  const sy = from.height / target.height;
  return `translate(${from.left - target.left}px, ${from.top - target.top}px) scale(${sx}, ${sy})`;
}

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * A clicked card on its own, over the blurred map: its picture flies from where it sat to the middle, with its Details
 * pane floating on the right. A click anywhere but the pane, or Escape, flies it home again.
 */
export function CardView({
  card,
  back,
  onClose,
  details,
}: {
  card: OpenCard;
  /** Where the card is on screen now, for the flight home. */
  back: () => ScreenRect | null;
  onClose: () => void;
  /** The Save's Details pane, floated on the right. */
  details?: (id: string) => ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  const [save, setSave] = useState<Save | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [video, setVideo] = useState(false);
  const [target, setTarget] = useState<ScreenRect | null>(null);
  const closing = useRef(false);

  useEffect(() => {
    let current = true;
    const px = Math.round(1600 * (globalThis.devicePixelRatio || 1));
    void readCard(card.id, px).then((read) => {
      if (!current || !read) return;
      setSave(read.save);
      setImage(read.image);
      setVideo(read.video !== null);
    });
    return () => {
      current = false;
    };
  }, [card.id]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () =>
      setTarget(place(card.aspect, root.clientWidth, root.clientHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [card.aspect]);

  /** The flight out, once the picture's place in the middle is known. */
  const flown = useRef(false);
  useLayoutEffect(() => {
    const picture = pictureRef.current;
    if (!picture || !target || flown.current) return;
    flown.current = true;
    if (prefersReducedMotion()) return;
    picture.animate(
      [{ transform: flight(card.from, target) }, { transform: "none" }],
      { duration: FLY_MS, easing: EASE },
    );
    rootRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: FLY_MS / 2,
      easing: EASE,
    });
    for (const part of rootRef.current?.querySelectorAll("[data-rise]") ?? []) {
      part.animate(
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        {
          duration: FLY_MS,
          delay: FLY_MS / 3,
          easing: EASE,
          fill: "backwards",
        },
      );
    }
  }, [card.from, target]);

  function close(): void {
    if (closing.current) return;
    closing.current = true;
    const picture = pictureRef.current;
    const home = back();
    if (!picture || !target || !home || prefersReducedMotion()) {
      onClose();
      return;
    }
    const away = picture.animate(
      [{ transform: "none" }, { transform: flight(home, target) }],
      { duration: FLY_MS * 0.8, easing: EASE, fill: "forwards" },
    );
    rootRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FLY_MS * 0.8,
      easing: "ease-in",
      fill: "forwards",
    });
    void away.finished.then(onClose, onClose);
  }

  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    /** Escape in a field of the Details pane leaves the field, not the card. */
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  useEffect(() => {
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, []);

  /** A click anywhere but the Details pane, or a video and its controls, flies the card home. */
  const onPress = useEffectEvent((event: MouseEvent) => {
    const pane = paneRef.current;
    const picture = pictureRef.current;
    if (event.button !== 0) return;
    const path = event.composedPath();
    if (pane && path.includes(pane)) return;
    if (video && picture && path.includes(picture)) return;
    close();
  });
  useEffect(() => {
    const root = rootRef.current;
    root?.addEventListener("click", onPress);
    return () => root?.removeEventListener("click", onPress);
  }, []);

  const title = save?.title?.trim() || hostOf(save?.url) || "Untitled";
  return (
    <div
      ref={rootRef}
      className={styles.view}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {target ? (
        <>
          <div
            ref={pictureRef}
            className={styles.picture}
            style={{
              left: target.left,
              top: target.top,
              width: target.width,
              height: target.height,
            }}
          >
            {video && save ? (
              /** The same player as the Library's preview, with its play, scrubber, time and mute controls. */
              <MediaViewer save={save} showControls={false} />
            ) : image ? (
              <img src={image} alt="" className={styles.image} />
            ) : null}
          </div>
        </>
      ) : null}
      {details ? (
        <aside
          ref={paneRef}
          data-rise
          className={styles.pane}
          aria-label="Details"
        >
          {details(card.id)}
        </aside>
      ) : null}
    </div>
  );
}
