import hero from "./scenes/hero.png";
/** The hero's windows, captured from the real app by `apps/desktop/demo/capture.ts`. */
import canvases from "./scenes/page-canvases.png";
import fish from "./scenes/page-fish.png";
import inbox from "./scenes/page-inbox.png";
import sources from "./scenes/page-sources.png";

/** One window per page of the app, in the order the hero's stack shows them. */
export const PAGE_IMAGES = [
  {
    id: "library",
    src: hero,
    alt: "Pond's Library: a grid of Saves from X, Instagram, Pinterest, and more, with one open in the inspector.",
  },
  {
    id: "inbox",
    src: inbox,
    alt: "Pond's Inbox: new Saves waiting for review, one open large.",
  },
  {
    id: "fish",
    src: fish,
    alt: "Pond's Fish: a school of chat characters, one chat open with the Saves it found.",
  },
  {
    id: "canvases",
    src: canvases,
    alt: "A Pond Canvas: Saves laid out freely on a board.",
  },
  {
    id: "sources",
    src: sources,
    alt: "Pond's Sources: the Accounts and Watches that bring Saves in.",
  },
];
