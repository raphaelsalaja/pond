"use client";

import { useEffect } from "react";

/** Whether focus is somewhere a key is text being typed, not a shortcut. */
function typing(): boolean {
  return (
    document.activeElement?.matches(
      "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
    ) ?? false
  );
}

/** Presses whichever button on the page carries the key as its shortcut. Renders nothing. */
export function Shortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey)
        return;
      if (typing()) return;
      const key = event.key.toLowerCase();
      const button = document.querySelector<HTMLElement>(
        `[data-shortcut="${CSS.escape(key)}"]`,
      );
      if (!button) return;
      event.preventDefault();
      button.click();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
