import { IconArrowLeft, IconSparkle } from "@pond/icons";
import { Button } from "@pond/ui";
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
import type { Save } from "@/features/saves/types";
import styles from "./styles.module.css";

/** The picture's largest share of the view, across and down. */
const FILL_WIDTH = 0.62;
const FILL_HEIGHT = 0.56;
/** How long the picture takes to fly from its card to the middle, and back. */
const FLY_MS = 420;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

export interface OpenCard {
  id: string;
  /** Where the card's picture was on screen when it was clicked, and its width over height. */
  from: ScreenRect;
  aspect: number;
}

/** The picture's box in the middle of a `width` × `height` view, a little above centre to leave room for its title. */
function stage(aspect: number, width: number, height: number): ScreenRect {
  const maxW = width * FILL_WIDTH;
  const maxH = height * FILL_HEIGHT;
  const w = Math.min(maxW, maxH * aspect);
  const h = w / aspect;
  return {
    left: (width - w) / 2,
    top: Math.max(24, height * 0.44 - h / 2),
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
 * A clicked card on its own, over the whole map: its picture flies from where it sat to the middle, with its title and
 * where it came from beneath, then Back, See Similar and Open. Back or Escape flies it home again.
 */
export function CardView({
  card,
  back,
  onClose,
  onOpen,
  onSimilar,
}: {
  card: OpenCard;
  /** Where the card is on screen now, for the flight home. */
  back: () => ScreenRect | null;
  onClose: () => void;
  onOpen: (id: string) => void;
  onSimilar: (id: string, title: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const [save, setSave] = useState<Save | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [target, setTarget] = useState<ScreenRect | null>(null);
  const closing = useRef(false);

  useEffect(() => {
    let current = true;
    const px = Math.round(1600 * (globalThis.devicePixelRatio || 1));
    void readCard(card.id, px).then((read) => {
      if (!current || !read) return;
      setSave(read.save);
      setImage(read.image);
    });
    return () => {
      current = false;
    };
  }, [card.id]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () =>
      setTarget(stage(card.aspect, root.clientWidth, root.clientHeight));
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
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  useEffect(() => {
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, []);

  const title = save?.title?.trim() || hostOf(save?.url) || "Untitled";
  const host = hostOf(save?.url);
  return (
    <div
      ref={rootRef}
      className={styles.view}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {target ? (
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
          {image ? <img src={image} alt="" className={styles.image} /> : null}
        </div>
      ) : null}
      <div
        className={styles.caption}
        style={target ? { top: target.top + target.height + 24 } : undefined}
      >
        <h2 className={styles.title}>{title}</h2>
        {host && save?.url ? (
          <a
            className={styles.source}
            href={save.url}
            target="_blank"
            rel="noreferrer"
          >
            {host}
          </a>
        ) : null}
        <div className={styles.actions}>
          <Button variant="secondary" onClick={close}>
            <IconArrowLeft />
            Back
          </Button>
          <Button variant="secondary" onClick={() => onSimilar(card.id, title)}>
            <IconSparkle />
            See Similar
          </Button>
          <Button variant="primary" onClick={() => onOpen(card.id)}>
            Open
          </Button>
        </div>
      </div>
    </div>
  );
}
