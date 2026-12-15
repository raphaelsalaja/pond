import { prefersReducedMotion } from "@pond/ui/shared/reduced-motion";
import { BETWEEN, INSIDE_NEXT, moveCamera } from "./library-camera";
import type { Card } from "./library-camera";

const BOOT_FADE_MS = 220;
const CARD_FADE_MS = 300;

/** Finishes a Library switch: the camera goes into the card that was waiting, while the Library fades in on it. */
async function arrive(boot: HTMLElement): Promise<void> {
  const doc = document.documentElement;
  const root = document.getElementById("root");
  const card = boot.querySelector<HTMLElement>(".boot-card");
  const peek = boot.querySelector<HTMLElement>(".boot-peek");
  const cards: Array<Card> = [];
  if (root) cards.push({ element: root, slot: 1 });
  if (card) cards.push({ element: card, slot: 1 });
  if (peek) cards.push({ element: peek, slot: 0 });

  const instant = prefersReducedMotion();
  doc.dataset.libraryZoom = "";
  root?.style.setProperty("opacity", "1");
  card?.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: CARD_FADE_MS,
    fill: "forwards",
  });
  await moveCamera(cards, BETWEEN, INSIDE_NEXT, instant).finished;

  boot.remove();
  root?.style.removeProperty("transform");
  root?.style.removeProperty("opacity");
  delete doc.dataset.libraryArrival;
  delete doc.dataset.libraryZoom;
}

export function dismissBootCover(): void {
  if (!globalThis.document) return;
  const el = document.getElementById("boot");
  if (!el || el.dataset.state === "out") return;

  el.dataset.state = "out";
  el.setAttribute("aria-busy", "false");

  if (document.documentElement.dataset.libraryArrival !== undefined) {
    void arrive(el);
    return;
  }

  const remove = () => {
    el.remove();
  };

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    remove();
    return;
  }

  el.addEventListener(
    "transitionend",
    (event) => {
      if (event.propertyName !== "opacity") return;
      remove();
    },
    { once: true },
  );
  window.setTimeout(remove, BOOT_FADE_MS);
}
