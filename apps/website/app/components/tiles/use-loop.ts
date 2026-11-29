"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Steps through a small animation's beats while it's on screen, holding each for its time and
 * starting over at the end. With reduced motion it rests on the last beat.
 */
export function useLoop(holds: ReadonlyArray<number>) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const settle = window.setTimeout(() => {
        setStill(true);
        setStep(holds.length - 1);
      }, 0);
      return () => window.clearTimeout(settle);
    }
    let timer = 0;
    let current = 0;
    let running = false;
    const next = () => {
      current = (current + 1) % holds.length;
      setStep(current);
      timer = window.setTimeout(next, holds[current] ?? 0);
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !running) {
          running = true;
          current = 0;
          setStep(0);
          timer = window.setTimeout(next, holds[0] ?? 0);
        } else if (!entry?.isIntersecting && running) {
          running = false;
          window.clearTimeout(timer);
        }
      },
      { threshold: 0.4 },
    );
    if (ref.current) observer.observe(ref.current);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [holds]);
  return { ref, step, still };
}
