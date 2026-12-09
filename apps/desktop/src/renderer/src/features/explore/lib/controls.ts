import {
  clampZoom,
  decelerate,
  flightAt,
  flightSeconds,
  flingAt,
  KEY_PAN_SHARE,
  KEY_ZOOM_FACTOR,
  keepOnMap,
  panBy,
  releaseVelocity,
  zoomAbout,
  zoomLimits,
} from "./camera";
import type { Sample } from "./camera";
import type { Camera } from "./cards";
import type { ExploreScene } from "./scene";

/** The app's Reduce Motion setting, or the system's when the app follows it. */
export function prefersReducedMotion(): boolean {
  if (document.documentElement.dataset.reduceMotion === "true") return true;
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );
}

/** A press that moves less than this, in CSS px, is a click rather than a drag. */
const CLICK_SLOP = 4;

/** Map-wide commands the keyboard can give: R jumps to a random card, S shuffles, Escape goes back to the map. */
export type ExploreCommand = "random" | "shuffle" | "home";

export interface ExploreControls {
  /** Flies the camera to `to`, or jumps there when motion is reduced. `onDone` runs once it lands, unless stopped first. */
  fly(to: Camera, onDone?: () => void): void;
  /** Stops any glide or flight where it is. */
  stop(): void;
  /** While false, the map ignores pointer, wheel and keys: a focused card has them. */
  setEnabled(enabled: boolean): void;
  detach(): void;
}

/**
 * Pointer, wheel and keyboard input for an Explore map. Dragging pans and flings on release; the wheel pans, as a
 * trackpad's two-finger scroll does, and pinch or a modifier wheel zooms about the pointer. Arrow keys pan a fifth of the
 * view, plus and minus zoom about the centre, 0 shows the whole map, and Enter or Space focuses the card nearest the
 * centre. `onFocusCard` receives that card, or the one clicked. R, S and Escape go to `onCommand`.
 */
export function attachControls(
  scene: ExploreScene,
  canvas: HTMLCanvasElement,
  onFocusCard: (card: number) => void,
  /** Returns whether it acted, so an unhandled Escape still reaches the rest of the app. */
  onCommand: (command: ExploreCommand) => boolean = () => false,
): ExploreControls {
  let enabled = true;
  let cancel: (() => void) | null = null;
  let drag: {
    id: number;
    x: number;
    y: number;
    moved: boolean;
    samples: Array<Sample>;
  } | null = null;

  const limits = () => zoomLimits(scene.fit());
  const viewSize = () => ({
    width: canvas.clientWidth || 1,
    height: canvas.clientHeight || 1,
  });

  function stop(): void {
    cancel?.();
    cancel = null;
  }

  function clamp(camera: Camera): Camera {
    return keepOnMap(
      { ...camera, zoom: clampZoom(camera.zoom, limits()) },
      scene.bounds,
    );
  }

  /** Moves the camera, kept over the map; false when the map's edge held it back. */
  function move(camera: Camera): boolean {
    const held = keepOnMap(camera, scene.bounds);
    scene.setCamera(held);
    return held.x === camera.x && held.y === camera.y;
  }

  function fly(target: Camera, onDone?: () => void): void {
    stop();
    const to = clamp(target);
    if (prefersReducedMotion()) {
      scene.setCamera(to);
      onDone?.();
      return;
    }
    const from = scene.camera;
    const seconds = flightSeconds(from, to, viewSize().width);
    let began = -1;
    cancel = scene.animate((now) => {
      if (began < 0) began = now;
      const t = Math.min(1, (now - began) / 1000 / seconds);
      scene.setCamera(flightAt(from, to, decelerate(t)));
      if (t < 1) return true;
      cancel = null;
      onDone?.();
      return false;
    });
  }

  function fling(vx: number, vy: number): void {
    stop();
    if (prefersReducedMotion() || (vx === 0 && vy === 0)) return;
    const from = scene.camera;
    let began = -1;
    cancel = scene.animate((now) => {
      if (began < 0) began = now;
      const { dx, dy, moving } = flingAt(vx, vy, (now - began) / 1000);
      return move(panBy(from, dx, dy)) && moving;
    });
  }

  function local(event: { clientX: number; clientY: number }) {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function onPointerDown(event: PointerEvent): void {
    if (!enabled || event.button !== 0) return;
    stop();
    canvas.setPointerCapture(event.pointerId);
    const { x, y } = local(event);
    drag = {
      id: event.pointerId,
      x,
      y,
      moved: false,
      samples: [{ x, y, t: event.timeStamp }],
    };
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.id) return;
    const { x, y } = local(event);
    const last = drag.samples.at(-1) ?? { x, y, t: event.timeStamp };
    if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < CLICK_SLOP) return;
    if (!drag.moved) canvas.dataset.dragging = "";
    drag.moved = true;
    move(panBy(scene.camera, x - last.x, y - last.y));
    drag.samples.push({ x, y, t: event.timeStamp });
    if (drag.samples.length > 32) drag.samples.shift();
  }

  function onPointerUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.id) return;
    const ended = drag;
    drag = null;
    delete canvas.dataset.dragging;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    if (!ended.moved) {
      const card = scene.cardAt(ended.x, ended.y);
      if (card >= 0) onFocusCard(card);
      return;
    }
    const { vx, vy } = releaseVelocity(ended.samples);
    /** A drag that came to rest before release stays where it is. */
    const idle = event.timeStamp - (ended.samples.at(-1)?.t ?? 0) > 60;
    if (!idle) fling(vx, vy);
  }

  function onPointerCancel(): void {
    drag = null;
    delete canvas.dataset.dragging;
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    if (!enabled) return;
    stop();
    const camera = scene.camera;
    if (event.ctrlKey || event.metaKey) {
      const { x, y } = local(event);
      const { width, height } = viewSize();
      const zoom = clampZoom(
        camera.zoom * Math.exp(-event.deltaY * 0.01),
        limits(),
      );
      move(zoomAbout(camera, zoom, x - width / 2, y - height / 2));
      return;
    }
    /** Line and page deltas come from mouse wheels; turn them into pixels so a notch moves a sensible distance. */
    const scale =
      event.deltaMode === 1
        ? 32
        : event.deltaMode === 2
          ? viewSize().height
          : 1;
    move(panBy(camera, -event.deltaX * scale, -event.deltaY * scale));
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!enabled || event.metaKey || event.ctrlKey || event.altKey) return;
    const camera = scene.camera;
    const { width, height } = viewSize();
    const stepX = (width * KEY_PAN_SHARE) / camera.zoom;
    const stepY = (height * KEY_PAN_SHARE) / camera.zoom;
    switch (event.key) {
      case "ArrowLeft":
        fly({ ...camera, x: camera.x - stepX });
        break;
      case "ArrowRight":
        fly({ ...camera, x: camera.x + stepX });
        break;
      case "ArrowUp":
        fly({ ...camera, y: camera.y - stepY });
        break;
      case "ArrowDown":
        fly({ ...camera, y: camera.y + stepY });
        break;
      case "+":
      case "=":
        fly({ ...camera, zoom: camera.zoom * KEY_ZOOM_FACTOR });
        break;
      case "-":
      case "_":
        fly({ ...camera, zoom: camera.zoom / KEY_ZOOM_FACTOR });
        break;
      case "0":
        fly(scene.fit());
        break;
      case "r":
      case "R":
        if (!onCommand("random")) return;
        break;
      case "s":
      case "S":
        if (!onCommand("shuffle")) return;
        break;
      case "Escape":
        if (!onCommand("home")) return;
        break;
      case "Enter":
      case " ": {
        const card = scene.nearestCard(
          width / 2,
          height / 2,
          Math.min(width, height) / 2,
        );
        if (card < 0) return;
        onFocusCard(card);
        break;
      }
      default:
        return;
    }
    /** The map has these keys while it has focus: the Library's own arrow and Enter bindings mustn't also run. */
    event.preventDefault();
    event.stopPropagation();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("keydown", onKeyDown);

  return {
    fly,
    stop,
    setEnabled(next) {
      enabled = next;
      if (!next) {
        stop();
        drag = null;
        delete canvas.dataset.dragging;
      }
    },
    detach() {
      stop();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("keydown", onKeyDown);
    },
  };
}
