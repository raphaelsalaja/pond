"use client";

import { useEffect, useRef, useState } from "react";
import { HERO } from "../../content/home";
import styles from "./styles.module.css";

/** Where things sit in `scenes/hero.png`, in its own 2848 × 1904 pixels. */

/**
 * The sidebar's counts, painted over the capture's own with a bigger Library's: each one's row
 * centre, the colour behind it, and the number to show, right-aligned where the original ends.
 */
const COUNT_RIGHT = 664;
const COUNTS = [
  { y: 332, fill: "#efefef", value: "12,480" },
  { y: 388, fill: "#fff", value: "342" },
  { y: 444, fill: "#fff", value: "1,206" },
  { y: 500, fill: "#fff", value: "186" },
  { y: 556, fill: "#fff", value: "94" },
  { y: 668, fill: "#fff", value: "57" },
  { y: 724, fill: "#fff", value: "23" },
  { y: 1236, fill: "#fff", value: "1,284" },
  { y: 1292, fill: "#fff", value: "2,417" },
  { y: 1348, fill: "#fff", value: "893" },
  { y: 1404, fill: "#fff", value: "640" },
  { y: 1460, fill: "#fff", value: "318" },
  { y: 1516, fill: "#fff", value: "1,052" },
];

const TYPE_MS = 70;
const START_MS = 1400;
const HOLD_MS = 4200;
const REST_MS = 1600;

type Phase = "idle" | "typing" | "found";

/**
 * Ask in the hero: a sentence types itself into the screenshot's search field, and the crumb
 * shows what it found. Drawn over the image in its own coordinates, so it scales with it, along
 * with the sidebar's counts. With reduced motion it shows the result and stays still.
 */
export function AskDemo() {
  const svg = useRef<SVGSVGElement>(null);
  const [typed, setTyped] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");

  useEffect(() => {
    let timer = 0;
    const wait = (ms: number, next: () => void) => {
      timer = window.setTimeout(next, ms);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      wait(0, () => {
        setTyped(HERO.ask.length);
        setPhase("found");
      });
      return () => window.clearTimeout(timer);
    }
    const type = (count: number) => {
      setTyped(count);
      if (count < HERO.ask.length) {
        wait(TYPE_MS, () => type(count + 1));
        return;
      }
      wait(TYPE_MS * 4, () => {
        setPhase("found");
        wait(HOLD_MS, () => {
          setPhase("idle");
          setTyped(0);
          wait(REST_MS, start);
        });
      });
    };
    /* A round only starts while the hero is on screen; scrolling back resumes it. */
    let visible = true;
    let waiting = false;
    const start = () => {
      if (!visible) {
        waiting = true;
        return;
      }
      setPhase("typing");
      type(1);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      if (visible && waiting) {
        waiting = false;
        start();
      }
    });
    if (svg.current) {
      observer.observe(svg.current);
    }
    wait(START_MS, start);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  return (
    <svg
      ref={svg}
      className={styles.ask}
      viewBox="0 0 2848 1904"
      data-phase={phase}
      aria-hidden
    >
      {COUNTS.map((count) => (
        <g key={count.y}>
          <rect
            x={COUNT_RIGHT - 104}
            y={count.y - 16}
            width={108}
            height={32}
            fill={count.fill}
          />
          <text className={styles.count} x={COUNT_RIGHT} y={count.y}>
            {count.value}
          </text>
        </g>
      ))}
      <text className={styles.crumb} x={808} y={155}>
        <tspan className={styles.slash}>/</tspan>
        <tspan dx={22}>{HERO.results}</tspan>
      </text>
      {phase !== "idle" && (
        <>
          <rect
            className={styles.field}
            x={765}
            y={222}
            width={640}
            height={46}
          />
          <text className={styles.query} x={774} y={246}>
            {HERO.ask.slice(0, typed)}
            <tspan className={styles.caret}>|</tspan>
          </text>
        </>
      )}
    </svg>
  );
}
