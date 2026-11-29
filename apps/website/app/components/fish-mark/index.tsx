"use client";

import type { CSSProperties } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { SPECIES_ART } from "./art";
import type { SpeciesArt } from "./art";
import { createAvatar, faceFor, restingEyes } from "./face";
import type { Avatar, Pose, Task } from "./face";
import { animate, reducedMotion } from "./ticker";
import type { Rig } from "./ticker";
import styles from "./styles.module.css";

/** A fish species the homepage can draw. */
export type Species = keyof typeof SPECIES_ART;

/** What a fish is busy with, which sets its face. */
export type { Task as FishTask } from "./face";

/** Hovering the row a fish sits in excites it, and pressing the row makes it hop. */
const HOST = "[data-fish-host]";

interface MarkVars extends CSSProperties {
  "--fish-color": string;
  "--fish-size": string;
}

function vars(color: string, size: number): MarkVars {
  return { "--fish-color": `var(--ds-${color})`, "--fish-size": `${size}px` };
}

function partTransform(
  [x, y]: readonly [number, number],
  angle: number,
  scale = 1,
): string {
  return `rotate(${angle} ${x} ${y}) translate(${x} ${y}) scale(${scale} 1) translate(${-x} ${-y})`;
}

/** The app's fish rig: it drifts, blinks, watches the pointer, and perks up on hover. */
function Stage({ art, task }: { art: SpeciesArt; task: Task | null }) {
  const id = useId();
  const clipId = `fish-${id.replaceAll(/[^a-zA-Z0-9_-]/g, "")}`;
  const [rest] = useState(() => restingEyes(art.head, faceFor(task)));
  const svgRef = useRef<SVGSVGElement>(null);
  const bodyRef = useRef<SVGGElement>(null);
  const tailRef = useRef<SVGPathElement>(null);
  const lureRef = useRef<SVGGElement>(null);
  const backEyeRef = useRef<SVGPathElement>(null);
  const frontEyeRef = useRef<SVGPathElement>(null);
  const avatarRef = useRef<Avatar | null>(null);
  const rigRef = useRef<Rig | null>(null);
  const taskRef = useRef(task);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const avatar = createAvatar({ head: art.head, pivot: art.pivot });
    avatar.task(taskRef.current);
    const writeEyes = (eyes: Pose["eyes"]) => {
      [backEyeRef.current, frontEyeRef.current].forEach((node, index) => {
        const eye = eyes[index];
        if (!node || !eye) return;
        node.setAttribute("d", eye.d);
        node.setAttribute("transform", eye.transform);
        node.setAttribute("opacity", String(eye.opacity));
      });
    };
    const rig: Rig = {
      element: svg,
      avatar,
      write(pose) {
        bodyRef.current?.setAttribute("transform", pose.transform);
        tailRef.current?.setAttribute(
          "transform",
          partTransform(art.tail.root, pose.tail.angle, pose.tail.scale),
        );
        if (art.lure) {
          lureRef.current?.setAttribute(
            "transform",
            partTransform(
              art.lure.root,
              pose.tail.angle * 0.5 + pose.trail * 140,
            ),
          );
        }
        writeEyes(pose.eyes);
      },
      rest() {
        bodyRef.current?.removeAttribute("transform");
        tailRef.current?.removeAttribute("transform");
        lureRef.current?.removeAttribute("transform");
        writeEyes(restingEyes(art.head, faceFor(taskRef.current)));
      },
    };
    avatarRef.current = avatar;
    rigRef.current = rig;

    const host = svg.closest(HOST) ?? svg;
    const enter = () => avatar.hover(true);
    const leave = () => avatar.hover(false);
    const press = (event: Event) => {
      if ("button" in event && event.button === 0) avatar.press();
    };
    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("pointerdown", press);
    const stop = animate(rig);
    return () => {
      stop();
      host.removeEventListener("pointerenter", enter);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("pointerdown", press);
      avatarRef.current = null;
      rigRef.current = null;
    };
  }, [art]);

  useEffect(() => {
    taskRef.current = task;
    avatarRef.current?.task(task);
    if (reducedMotion()) rigRef.current?.rest();
  }, [task]);

  const [back, front] = rest;
  return (
    <svg
      ref={svgRef}
      className={styles.stage}
      viewBox={art.viewBox}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          {art.body.map((d) => (
            <path key={d} d={d} />
          ))}
        </clipPath>
      </defs>
      <g ref={bodyRef} fill="var(--avatar-body)">
        <path ref={tailRef} d={art.tail.d} />
        {art.lure ? (
          <g ref={lureRef}>
            <path
              d={art.lure.stalk}
              fill="none"
              stroke="var(--avatar-body)"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <circle cx={art.lure.bulb[0]} cy={art.lure.bulb[1]} r="1.6" />
          </g>
        ) : null}
        {art.body.map((d) => (
          <path key={d} d={d} />
        ))}
        <g clipPath={`url(#${clipId})`} fill="var(--avatar-eyes)">
          <path
            ref={backEyeRef}
            d={back.d}
            transform={back.transform}
            opacity={back.opacity}
          />
          <path
            ref={frontEyeRef}
            d={front.d}
            transform={front.transform}
            opacity={front.opacity}
          />
        </g>
      </g>
    </svg>
  );
}

/**
 * A fish as the app draws it, alive: it drifts and blinks, turns toward a nearby pointer, and
 * perks up while you hover the row it sits in (mark that row with `data-fish-host`).
 */
export function FishMark({
  species,
  color,
  size = 28,
  task = null,
}: {
  species: Species;
  /** A theme color name, such as orange or blue. */
  color: string;
  size?: number;
  task?: Task | null;
}) {
  return (
    <span className={styles.mark} style={vars(color, size)} aria-hidden>
      <Stage key={species} art={SPECIES_ART[species]} task={task} />
    </span>
  );
}
