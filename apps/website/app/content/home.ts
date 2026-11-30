/** Every word on the homepage. */

const REPO = "https://github.com/raphaelsalaja/pond";
const WIKI = `${REPO}/wiki`;

/** The site is the homepage and two policies; everything else lives on GitHub. */
export const LINKS = {
  repo: REPO,
  releases: `${REPO}/releases`,
  docs: WIKI,
  mcp: `${WIKI}/Model-Context-Protocol`,
  api: `${WIKI}/Local-API`,
  cli: `${WIKI}/Command-Line`,
  coffee: "https://buymeacoffee.com/raphaelsalaja",
  twitter: "https://x.com/raphaelsalaja",
  raycast: `${REPO}/tree/main/apps/raycast`,
};

export const HERO = {
  /** Two whole phrases of about the same length, one per line, so neither line hangs. */
  title: ["Your new home for", "everything you collect."],
  line: "Collect images, videos, and files from anywhere. Everything you love, kept in sync in one Library.",
  /** Typed into the screenshot's search field; it matches the four looks from November in view. */
  ask: "outfits I saved this month",
  results: "Search results (4)",
};

/** A feature cell: its name, and one sentence under it. */
export interface Tile {
  label: string;
  body: string;
}

/** What Pond does, four cells under one heading, each with a small piece of the app. */
export const FEATURES = {
  heading: {
    lead: "A Library that keeps up.",
  },
  processing: {
    label: "Reads every Save",
    body: "Pond captions images, reads the text inside them, and transcribes video, all on your computer, so a search finds what’s in a Save, not just its title.",
  },
  inbox: {
    label: "Sort with one key",
    body: "New Saves land in the Inbox. Keep, trash, or file each one with a single key, or snooze it until you have time, without reaching for the mouse.",
  },
  downloads: {
    label: "Watch everything arrive",
    body: "See every Save and file as it comes in, with its progress beside it. Anything that fails stays in the list, ready to retry or cancel when you’re back.",
  },
  canvases: {
    label: "Lay it all out",
    body: "Arrange Saves from any Folder on a free board, draw connectors between them, and add notes, text, and shapes. One Save can sit on many Canvases.",
  },
} satisfies { heading: { lead: string } } & Record<
  "processing" | "inbox" | "downloads" | "canvases",
  Tile
>;

/** The Sources section: what Pond connects to, beside the pile of Sites. */
export interface SourcesSection {
  title: string;
  body: string;
}

export const SOURCES: SourcesSection = {
  title: "Connect anything.",
  body: "X, Instagram, Pinterest, or any web page. Sign in once, and Pond keeps bringing in everything you like and save.",
};

/** AI in Pond: Fish inside it, and your own tools reaching in, in four cells under one heading. */
export const AI = {
  heading: {
    lead: "AI that works for your Library.",
  },
  fish: {
    label: "Fish do the busywork",
    body: "Give a fish one job, like tagging new Saves or filing them into Folders. It runs when new Saves arrive or on a schedule, and asks before it changes anything.",
  },
  chat: {
    label: "Ask in plain words",
    body: "Describe what you’re looking for the way you’d say it out loud, and a fish answers from your own Saves, with the ones it found right in the reply.",
  },
  mcp: {
    label: "Bring your own agent",
    body: "Claude, ChatGPT, and Cursor can search your Library and open your Saves over MCP, so the agent you already use knows everything you’ve kept.",
  },
  cli: {
    label: "Script your Library",
    body: "Search and change your Saves from a terminal with the CLI, or from your own code through the local API, with everything running on your computer.",
  },
} satisfies { heading: { lead: string } } & Record<
  "fish" | "chat" | "mcp" | "cli",
  Tile
>;

/** The last word before the footer: the hero's promise again, with the downloads. */
/** The card after AI: Pond is free, and the people who use it build it. */
export const COMMUNITY = {
  title: ["Join the people", "building Pond."],
  line: "Other save apps bill you every month. Pond is free for good, and every change ships in the open. Star it, report a bug, or buy a coffee to keep it going.",
  coffee: "Buy Me a Coffee",
  star: "Star on GitHub",
  stats: {
    stars: "Stars on GitHub",
    contributors: "Contributors",
    releases: "Releases shipped",
    price: { label: "Price, forever", value: "$0" },
  },
};

export const CLOSING = {
  title: "Never lose a save again.",
  line: "Free and open source.",
};
