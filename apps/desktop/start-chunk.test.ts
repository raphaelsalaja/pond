import { expect, it } from "vitest";
import { startChunks } from "./start-chunk";

interface Links {
  now?: ReadonlyArray<string>;
  later?: ReadonlyArray<string>;
}

/** `app` starts Pond, `worker` and `popup` are other entries. */
const graph = {
  app: {
    now: ["grid", "store", "dates", "menu"],
    later: ["settings", "route?split"],
  },
  grid: { now: ["store"] },
  store: {},
  dates: {},
  menu: {},
  settings: { now: ["form"] },
  form: {},
  "route?split": { now: ["cards"] },
  cards: {},
  worker: { now: ["store"], later: ["dates", "menu"] },
  popup: { now: ["store"] },
} satisfies Record<string, Links>;
const links = new Map<string, Links>(Object.entries(graph));
const context = {
  getModuleInfo: (id: string) => {
    const { now = [], later = [] } = links.get(id) ?? {};
    return { importedIds: now, dynamicallyImportedIds: later };
  },
};

function chunks() {
  const nameFor = startChunks("start", {
    start: "app",
    alsoAtStart: /\?split$/,
    others: ["worker", "popup"],
  });
  return (id: string) => nameFor(id, context);
}

it("keeps everything only the launch loads in one chunk", () => {
  const nameFor = chunks();
  expect(["app", "grid", "route?split", "cards"].map(nameFor)).toEqual([
    "start",
    "start",
    "start",
    "start",
  ]);
});

it("leaves what loads later on its own", () => {
  const nameFor = chunks();
  expect(nameFor("settings")).toBeNull();
  expect(nameFor("form")).toBeNull();
});

it("keeps modules another entry loads out of the launch chunk", () => {
  expect(chunks()("store")).toMatch(/^start-shared-/);
});

it("parts modules that another entry loads at different times", () => {
  const nameFor = chunks();
  const names = ["store", "dates", "menu"].map(nameFor);
  expect(new Set(names).size).toBe(3);
});
