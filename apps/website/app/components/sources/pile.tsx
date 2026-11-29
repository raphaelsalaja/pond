"use client";

import { BrandTile } from "@pond/ui";
import {
  Bodies,
  Body,
  Composite,
  Constraint,
  Engine,
  Sleeping,
} from "matter-js";
import { useLayoutEffect, useRef } from "react";
import { SITES } from "./sites";
import styles from "./styles.module.css";

/** A seeded random, so the pile drops the same way on every visit. */
function seeded(start: number) {
  let seed = start;
  return () => {
    seed += 0x6d_2b_79_f5;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Every Site once, then a second of the first few, so the heap fills its half without crowding it. */
const COUNT = 28;
const TILES = Array.from({ length: COUNT }, (_, index) => {
  const site = SITES[index % SITES.length];
  return site ? { ...site, key: `${site.name}-${index}` } : null;
}).filter((tile) => tile !== null);

const SIZE = 72;
/** Walls this thick and this long never need resizing; only their positions follow the box. */
const WALL = 80;
const REACH = 10_000;
const MAX_SPEED = 24;
/** Bodies exactly the size of the drawn tiles, with the same corners, so tiles touch and never overlap. */
const BODY = SIZE;

const OPTIONS = {
  restitution: 0.32,
  friction: 0.2,
  frictionAir: 0.018,
  slop: 0.01,
  sleepThreshold: 36,
  chamfer: { radius: 16 },
};

/**
 * Every Site's icon in a physical pile, as the bots pile on the author's homepage works: the tiles
 * drop into the box when it comes into view and settle against each other, and you can grab
 * one and throw it. With reduced motion the pile is already settled.
 */
export function Pile() {
  const stage = useRef<HTMLUListElement>(null);
  const nodes = useRef<Array<HTMLLIElement | null>>([]);

  useLayoutEffect(() => {
    const root = stage.current;
    if (!root) return;
    const tiles = nodes.current.filter((node): node is HTMLLIElement =>
      Boolean(node),
    );
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const half = SIZE / 2;
    /* The box's size now; the tiles rest on its bottom edge and against its sides. */
    let width = root.clientWidth;
    let height = root.clientHeight;
    const minX = half;
    let maxX = width - half;
    let maxY = height - half;
    const random = seeded(21);

    const engine = Engine.create({
      enableSleeping: true,
      gravity: { x: 0, y: 1.05, scale: 0.001 },
      positionIterations: 12,
      velocityIterations: 8,
    });
    const floor = Bodies.rectangle(0, 0, REACH, WALL, { isStatic: true });
    const left = Bodies.rectangle(0, 0, WALL, REACH, { isStatic: true });
    const right = Bodies.rectangle(0, 0, WALL, REACH, { isStatic: true });
    const walls = [floor, left, right];
    /** Puts the floor just under the box and the sides just outside it. */
    const fit = () => {
      Body.setPosition(floor, { x: width / 2, y: height + WALL / 2 });
      Body.setPosition(left, { x: -WALL / 2, y: height - REACH / 2 });
      Body.setPosition(right, { x: width + WALL / 2, y: height - REACH / 2 });
    };
    fit();
    /* The tiles drop over the middle of the box, at most half its width, so they heap up. */
    const span = Math.min(maxX - minX, Math.max(SIZE * 4, (maxX - minX) / 2));
    const from = (minX + maxX - span) / 2;
    const columns = Math.max(1, Math.floor(span / (SIZE + 4)));
    const bodies = tiles.map((_, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x =
        from + ((column + 0.5) / columns) * span + (random() - 0.5) * 16;
      const y = -SIZE * 1.5 - row * (SIZE + 12) - random() * 24;
      const body = Bodies.rectangle(
        Math.min(maxX, Math.max(minX, x)),
        y,
        BODY,
        BODY,
        { ...OPTIONS, angle: (random() - 0.5) * 1.2 },
      );
      Body.setAngularVelocity(body, (random() - 0.5) * 0.1);
      return body;
    });
    Composite.add(engine.world, [...walls, ...bodies]);

    const draw = () => {
      tiles.forEach((node, index) => {
        const body = bodies[index];
        if (!body) return;
        const x = body.position.x - half;
        const y = body.position.y - half;
        node.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${body.angle.toFixed(4)}rad)`;
      });
    };

    const cleanup: Array<() => void> = [];
    const teardown = () => {
      for (const undo of cleanup) undo();
      Composite.clear(engine.world, false);
      Engine.clear(engine);
    };

    const settle = () => {
      for (let step = 0; step < 720; step += 1) {
        Engine.update(engine, 1000 / 60);
      }
      draw();
    };
    /**
     * Follows the box when it changes size: the walls move to its new edges, and any tile left
     * outside is pulled back in and woken, so the pile always rests on the bottom and the sides.
     */
    const refit = (after: () => void) => {
      const observer = new ResizeObserver(() => {
        if (root.clientWidth === width && root.clientHeight === height) return;
        width = root.clientWidth;
        height = root.clientHeight;
        maxX = width - half;
        maxY = height - half;
        fit();
        for (const body of bodies) {
          Body.setPosition(body, {
            x: Math.min(maxX, Math.max(minX, body.position.x)),
            y: Math.min(maxY, body.position.y),
          });
          Sleeping.set(body, false);
        }
        after();
      });
      observer.observe(root);
      cleanup.push(() => observer.disconnect());
    };

    if (reduced) {
      settle();
      refit(settle);
      return teardown;
    }

    let frame = 0;
    let last = 0;
    let drag: {
      body: Body;
      node: HTMLElement;
      pointer: number;
      grip: Constraint;
    } | null = null;

    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    cleanup.push(stop);
    const loop = (now: number) => {
      const dt = last ? Math.min(now - last, 32) : 1000 / 60;
      last = now;
      if (drag) Sleeping.set(drag.body, false);
      Engine.update(engine, dt);
      for (const body of bodies) {
        if (Body.getSpeed(body) > MAX_SPEED) Body.setSpeed(body, MAX_SPEED);
      }
      draw();
      if (!drag && bodies.every((body) => body.isSleeping)) {
        stop();
        return;
      }
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      if (frame) return;
      last = 0;
      frame = requestAnimationFrame(loop);
    };

    const point = (event: PointerEvent) => {
      const box = root.getBoundingClientRect();
      return {
        x: Math.min(maxX, Math.max(minX, event.clientX - box.left)),
        y: Math.min(maxY, Math.max(half, event.clientY - box.top)),
      };
    };
    const release = () => {
      if (!drag) return;
      Composite.remove(engine.world, drag.grip);
      delete drag.node.dataset.held;
      drag = null;
    };
    const listen = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement,
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
    ) => {
      target.addEventListener(type, handler);
      cleanup.push(() => target.removeEventListener(type, handler));
    };

    tiles.forEach((node, index) => {
      listen(node, "pointerdown", (event) => {
        if (event.button !== 0) return;
        const body = bodies[index];
        if (!body) return;
        release();
        const here = point(event);
        const grip = Constraint.create({
          pointA: here,
          bodyB: body,
          pointB: { x: here.x - body.position.x, y: here.y - body.position.y },
          length: 0,
          stiffness: 0.16,
          damping: 0.1,
        });
        Composite.add(engine.world, grip);
        drag = { body, node, pointer: event.pointerId, grip };
        node.dataset.held = "";
        Sleeping.set(body, false);
        node.setPointerCapture(event.pointerId);
        start();
      });
    });
    listen(root, "pointermove", (event) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      drag.grip.pointA = point(event);
    });
    const up = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      release();
    };
    listen(root, "pointerup", up);
    listen(root, "pointercancel", up);

    /* The tiles drop in the first time the box comes into view, and pause while it's away. */
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) start();
      else stop();
    });
    observer.observe(root);
    cleanup.push(() => observer.disconnect());
    refit(start);

    return teardown;
  }, []);

  return (
    <ul ref={stage} className={styles.pile} aria-hidden>
      {TILES.map((site, index) => (
        <li
          key={site.key}
          ref={(node) => {
            nodes.current[index] = node;
          }}
          className={styles.tile}
        >
          <BrandTile size={SIZE} className={styles.icon}>
            <site.icon width={SIZE} height={SIZE} />
          </BrandTile>
        </li>
      ))}
    </ul>
  );
}
