import type { LibraryArrival } from "../shared/library-zoom";

/**
 * Redraws the zoomed-out view a Library switch reloaded from, as soon as the boot cover is parsed.
 * The preload does it because the bundle can run after the first paint, which would flash the plain boot screen.
 */
export function drawArrival(arrival: LibraryArrival): void {
  const draw = () => {
    const boot = document.getElementById("boot");
    const card = boot?.querySelector(".boot-card");
    if (!boot || !card) return false;
    const title = card.querySelector(".boot-title");
    const logo = card.querySelector("img");
    if (title) title.textContent = `Opening ${arrival.name}`;
    if (logo && arrival.icon) logo.src = arrival.icon;
    const peek = boot.querySelector<HTMLElement>(".boot-peek");
    if (peek && arrival.peek) {
      peek.style.backgroundImage = `url("${arrival.peek}")`;
    }
    boot.setAttribute("aria-label", `Opening ${arrival.name}`);
    const root = document.documentElement;
    if (arrival.shell.theme) root.dataset.theme = arrival.shell.theme;
    for (const [name, value] of Object.entries(arrival.tokens)) {
      root.style.setProperty(name, value);
    }
    root.dataset.libraryArrival = "";
    return true;
  };
  if (draw()) return;
  const observer = new MutationObserver(() => {
    if (draw()) observer.disconnect();
  });
  observer.observe(document, { childList: true, subtree: true });
}
