import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Camera } from "./cards";
import { attachControls } from "./controls";
import type { ExploreControls } from "./controls";
import type { ExploreScene, ExploreStats } from "./scene";

const STATS: ExploreStats = {
  cards: 0,
  frames: 0,
  workMs: 0,
  visible: 0,
  textured: 0,
  swatches: 0,
  drawCalls: 0,
  wanting: 0,
  behind: 0,
  decodes: 0,
  failures: 0,
  uploadBytes: 0,
  pages: 0,
  textureBytes: 0,
  peakTextureBytes: 0,
  evictions: 0,
  rejected: 0,
  bitmapCacheEntries: 0,
  bitmapCacheBytes: 0,
  settled: true,
};

/** A map 1,000 world units wide around the origin, in an 800 × 500 view that fits it at zoom 0.5. */
function stubScene(): ExploreScene & {
  asked: Array<Array<number>>;
  pointed: Array<Array<number> | null>;
} {
  let camera: Camera = { x: 0, y: 0, zoom: 0.5 };
  const asked: Array<Array<number>> = [];
  const pointed: Array<Array<number> | null> = [];
  return {
    asked,
    pointed,
    get camera() {
      return camera;
    },
    ids: [],
    bounds: { minX: -500, minY: -300, maxX: 500, maxY: 300 },
    cardAt: () => -1,
    pointer(px, py) {
      pointed.push([px, py]);
    },
    pointerLeft() {
      pointed.push(null);
    },
    nearestCard(px, py, reach) {
      asked.push([px, py, reach]);
      return 7;
    },
    cardRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    drawnRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    cameraOn: () => camera,
    aspect: () => 1,
    setCamera(next) {
      camera = next;
    },
    fit: () => ({ x: 0, y: 0, zoom: 0.5 }),
    animate: () => () => {},
    highlight() {},
    filter() {},
    arrange() {},
    setDepth() {},
    setLens() {},
    select() {},
    cardsIn: () => [],
    setGroups() {},
    hoveredGroup: () => -1,
    groupRect: () => null,
    groupAt: () => -1,
    resize() {},
    stats: () => STATS,
    handOff() {
      throw new Error("The stub scene has nothing to hand off");
    },
    destroy() {},
  };
}

function press(target: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe("Explore controls", () => {
  let canvas: HTMLCanvasElement;
  let scene: ReturnType<typeof stubScene>;
  let onFocusCard: ReturnType<typeof vi.fn<(card: number) => void>>;
  let controls: ExploreControls;
  let commands: Array<string>;
  let shuffled: boolean;

  beforeEach(() => {
    /** Reduced motion makes every flight a jump, so each key's result is there at once. */
    document.documentElement.dataset.reduceMotion = "true";
    canvas = document.createElement("canvas");
    Object.defineProperty(canvas, "clientWidth", { value: 800 });
    Object.defineProperty(canvas, "clientHeight", { value: 500 });
    document.body.append(canvas);
    scene = stubScene();
    onFocusCard = vi.fn<(card: number) => void>();
    commands = [];
    shuffled = false;
    controls = attachControls(scene, canvas, onFocusCard, (command) => {
      commands.push(command);
      if (command === "shuffle") shuffled = true;
      if (command === "home") {
        if (!shuffled) return false;
        shuffled = false;
      }
      return true;
    });
  });

  afterEach(() => {
    controls.detach();
    canvas.remove();
    delete document.documentElement.dataset.reduceMotion;
  });

  it("pans a fifth of the view with the arrow keys", () => {
    press(canvas, "ArrowRight");
    expect(scene.camera).toEqual({ x: 320, y: 0, zoom: 0.5 });
    press(canvas, "ArrowUp");
    expect(scene.camera).toEqual({ x: 320, y: -200, zoom: 0.5 });
  });

  it("zooms by twice with plus and minus, and 0 shows the whole map", () => {
    press(canvas, "+");
    expect(scene.camera.zoom).toBe(1);
    press(canvas, "-");
    press(canvas, "-");
    expect(scene.camera.zoom).toBe(0.25);
    /** No wider than half the fit. */
    press(canvas, "-");
    expect(scene.camera.zoom).toBe(0.25);
    press(canvas, "ArrowLeft");
    press(canvas, "0");
    expect(scene.camera).toEqual({ x: 0, y: 0, zoom: 0.5 });
  });

  it("stops at the map's edge", () => {
    for (let i = 0; i < 10; i++) press(canvas, "ArrowRight");
    expect(scene.camera.x).toBe(500);
  });

  it("focuses the card in the middle on Enter, and keeps the key from the Library's bindings", () => {
    const library = vi.fn();
    window.addEventListener("keydown", library);
    const event = press(canvas, "Enter");
    window.removeEventListener("keydown", library);
    expect(scene.asked).toEqual([[400, 250, 250]]);
    expect(onFocusCard).toHaveBeenCalledWith(7);
    expect(event.defaultPrevented).toBe(true);
    expect(library).not.toHaveBeenCalled();
  });

  it("scrolls to pan and zooms about the pointer with a modifier", () => {
    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 100, deltaY: 50, cancelable: true }),
    );
    expect(scene.camera).toEqual({ x: 200, y: 100, zoom: 0.5 });
    canvas.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -100,
        ctrlKey: true,
        clientX: 600,
        clientY: 250,
        cancelable: true,
      }),
    );
    /** jsdom lays the canvas out at the origin, so the pointer is 200 px right of the view's centre and stays over one world point. */
    expect(scene.camera.zoom).toBeCloseTo(0.5 * Math.E, 9);
    expect(scene.camera.x + 200 / scene.camera.zoom).toBeCloseTo(600, 6);
    expect(scene.camera.y).toBeCloseTo(100, 6);
  });

  it("jumps on R, shuffles on S and goes back to the map on Escape", () => {
    expect(press(canvas, "r").defaultPrevented).toBe(true);
    expect(press(canvas, "S").defaultPrevented).toBe(true);
    expect(press(canvas, "Escape").defaultPrevented).toBe(true);
    expect(commands).toEqual(["random", "shuffle", "home"]);
  });

  it("lets Escape through to the app when the map isn't shuffled", () => {
    const app = vi.fn();
    window.addEventListener("keydown", app);
    const event = press(canvas, "Escape");
    window.removeEventListener("keydown", app);
    expect(event.defaultPrevented).toBe(false);
    expect(app).toHaveBeenCalledOnce();
  });

  it("lands a flight before going on to what comes next", () => {
    const landed = vi.fn();
    controls.fly({ x: 100, y: 50, zoom: 1 }, landed);
    expect(scene.camera).toEqual({ x: 100, y: 50, zoom: 1 });
    expect(landed).toHaveBeenCalledOnce();
  });

  it("moves the lens with the pointer and closes it when the pointer leaves", () => {
    canvas.dispatchEvent(
      new PointerEvent("pointermove", { clientX: 120, clientY: 80 }),
    );
    canvas.dispatchEvent(new PointerEvent("pointerleave"));
    expect(scene.pointed).toEqual([[120, 80], null]);
  });

  it("leaves the map still while a card is focused", () => {
    controls.setEnabled(false);
    press(canvas, "ArrowRight");
    press(canvas, "Enter");
    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 100, cancelable: true }),
    );
    expect(scene.camera).toEqual({ x: 0, y: 0, zoom: 0.5 });
    expect(onFocusCard).not.toHaveBeenCalled();
    expect(scene.pointed.at(-1)).toBeNull();
    controls.setEnabled(true);
    press(canvas, "ArrowRight");
    expect(scene.camera.x).toBe(320);
  });
});
