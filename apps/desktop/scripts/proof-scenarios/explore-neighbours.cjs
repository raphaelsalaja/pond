/**
 * Explore with Saves in eight colour families, each family one topic in meaning: focus a card and its neighbourhood
 * lights up, hop to a neighbour, jump at random, shuffle and go back, then add Saves while the map is open.
 */
const { app } = require("electron");
const { seedVectors } = require("../harness/vectors.cjs");

const theme =
  process.argv.find((arg) => arg.startsWith("--theme="))?.slice(8) ?? "light";

const FAMILIES = [
  { name: "Lagoon", colors: ["#155e75", "#a5f3fc"] },
  { name: "Ember", colors: ["#9a3412", "#fed7aa"] },
  { name: "Fern", colors: ["#14532d", "#bbf7d0"] },
  { name: "Dusk", colors: ["#4c1d95", "#ddd6fe"] },
  { name: "Slate", colors: ["#1f2937", "#e5e7eb"] },
  { name: "Saffron", colors: ["#a16207", "#fef08a"] },
  { name: "Rose", colors: ["#9f1239", "#fecdd3"] },
  { name: "Cobalt", colors: ["#1e3a8a", "#bfdbfe"] },
];
const SIZES = [
  [1400, 1000],
  [1000, 1300],
  [1200, 1200],
  [1600, 900],
  [900, 1400],
];

const topics = new Map();

async function add(ctx, count, offset = 0) {
  for (let i = 0; i < count; i++) {
    const n = offset + i;
    const family = n % FAMILIES.length;
    await ctx.seed.image({
      title: `${FAMILIES[family].name} ${Math.floor(n / FAMILIES.length) + 1}`,
      size: SIZES[(n * 7) % SIZES.length],
      colors: FAMILIES[family].colors,
    });
    topics.set(ctx.seed.saves.at(-1), family);
  }
}

async function embed(ctx) {
  const { version } = await ctx.query("explore.layout", {});
  seedVectors(
    app.getPath("userData"),
    version,
    () => true,
    (id) => topics.get(id) ?? 0,
  );
}

/** The window point at the centre of the card nearest the middle of the map. */
async function middleCard(ctx) {
  return ctx.eval(`(() => {
    const scene = window.pondExplore;
    const bounds = document.querySelector("[data-explore-canvas]").getBoundingClientRect();
    const card = scene.nearestCard(bounds.width / 2, bounds.height / 2, bounds.width);
    const rect = scene.cardRect(card);
    return { x: bounds.left + rect.left + rect.width / 2, y: bounds.top + rect.top + rect.height / 2 };
  })()`);
}

async function zoomIn(ctx, factor) {
  await ctx.eval(
    `(() => { const s = window.pondExplore; const f = s.fit(); s.setCamera({ ...f, zoom: f.zoom * ${factor} }); return true; })()`,
  );
  await ctx.wait(1200);
}

async function cells(ctx) {
  const layout = await ctx.query("explore.layout", {});
  return Object.fromEntries(
    layout.ids.map((id, i) => [id, `${layout.cols[i]},${layout.rows[i]}`]),
  );
}

exports.run = async (ctx) => {
  await add(ctx, 96);
  await embed(ctx);
  await ctx.navigate("/");
  await ctx.click('button[aria-label="Explore Library"]');
  await ctx.waitFor("[data-explore-ready]", 60_000);
  await ctx.wait(1500);
  await ctx.shot("map");

  if (theme === "light") {
    await ctx.record("neighbourhoods", async () => {
      await zoomIn(ctx, 1.8);
      const card = await middleCard(ctx);
      await ctx.mouse(card.x, card.y, "click");
      await ctx.waitFor("[data-explore-neighbour]", 10_000);
      await ctx.wait(1600);
      await ctx.click("[data-explore-neighbour]");
      await ctx.waitFor("[data-explore-neighbour]", 10_000);
      await ctx.wait(1600);
      await ctx.key("Escape");
      await ctx.wait(700);
      await ctx.key("r");
      await ctx.waitFor("[data-explore-neighbour]", 10_000);
      await ctx.wait(1500);
      await ctx.key("Escape");
      await ctx.wait(600);
      await ctx.key("s");
      await ctx.wait(1600);
      await ctx.key("Escape");
      await ctx.wait(1400);
    });
  }

  await ctx.eval(
    "window.pondExplore.setCamera(window.pondExplore.fit()); true",
  );
  await zoomIn(ctx, 1.8);
  const card = await middleCard(ctx);
  await ctx.mouse(card.x, card.y, "click");
  await ctx.waitFor("[data-explore-neighbour]", 10_000);
  await ctx.wait(1500);
  await ctx.shot("focus");
  await ctx.key("Escape");
  await ctx.wait(800);
  await ctx.click('[aria-keyshortcuts="S"]');
  await ctx.wait(1800);
  await ctx.shot("shuffle");
  await ctx.key("Escape");
  await ctx.wait(1400);

  if (theme === "light") {
    await ctx.eval(
      "window.pondExplore.setCamera(window.pondExplore.fit()); true",
    );
    await ctx.wait(800);
    const before = await cells(ctx);
    await ctx.record("arrivals", async () => {
      await ctx.wait(800);
      await add(ctx, 8, 96);
      await embed(ctx);
      /** The map reads again 1.5 s after the last change. */
      await ctx.wait(4500);
    });
    const after = await cells(ctx);
    const shown = await ctx.eval("window.pondExplore.ids.length");
    if (shown !== Object.keys(after).length)
      throw new Error(
        `the map shows ${shown} cards, not ${Object.keys(after).length}`,
      );
    const moved = Object.keys(before).filter((id) => after[id] !== before[id]);
    console.log(
      `PROOF arrivals: ${Object.keys(after).length - Object.keys(before).length} placed, ${moved.length} of ${Object.keys(before).length} existing cards moved`,
    );
    if (moved.length > 0) throw new Error(`${moved.length} cards moved`);
  }
};
