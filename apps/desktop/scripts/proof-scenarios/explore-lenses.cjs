/**
 * Explore's lenses: Saves in eight colour families, each family one topic in meaning, with months, sources, authors and
 * kinds spread across them. Gather by each lens and back, filter by a source, and open a Save from Show in Explore.
 */
const { readdirSync } = require("node:fs");
const nodePath = require("node:path");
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
];
const SOURCES = ["local", "pinterest", "instagram", "x", "are.na"];
const AUTHORS = [
  "Mira Okafor",
  "Jun Tanaka",
  "Ines Duarte",
  "Theo Lindqvist",
  null,
];
const KINDS = ["image", "image", "image", "video", "document"];

const topics = new Map();

/** Writes each Save's month, source, author and kind into the sandbox index, as if it had been saved that way. */
function describe(ids) {
  const Database = require("better-sqlite3");
  const folder = nodePath.join(app.getPath("userData"), "indexes");
  const file = readdirSync(folder).find((name) => name.endsWith(".db"));
  if (!file) throw new Error(`no index in ${folder}`);
  const sqlite = new Database(nodePath.join(folder, file));
  sqlite.pragma("busy_timeout = 30000");
  const set = sqlite.prepare(
    "UPDATE saves SET saved_at = ?, source = ?, author = ?, media_type = ? WHERE id = ?",
  );
  const now = new Date(2026, 11, 1).getTime();
  sqlite.transaction(() => {
    for (const [n, id] of ids.entries()) {
      const month = (n * 5) % 6;
      set.run(
        now - month * 31 * 86_400_000 - n * 3_600_000,
        SOURCES[(n * 3) % SOURCES.length],
        AUTHORS[(n * 7) % AUTHORS.length],
        KINDS[(n * 11) % KINDS.length],
        id,
      );
    }
  })();
  sqlite.close();
}

/** The window point at the centre of an element matching a role and its text. */
async function pointAt(ctx, role, text) {
  const selector = role === "button" ? "button" : `[role="${role}"]`;
  const point = await ctx.eval(`(() => {
    const found = [...document.querySelectorAll('${selector}')].find((el) => el.textContent.trim().startsWith(${JSON.stringify(text)}));
    if (!found) return null;
    const box = found.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  })()`);
  if (!point) throw new Error(`no ${role} "${text}"`);
  return point;
}

async function pick(ctx, menu, role, item) {
  const trigger = await pointAt(ctx, "button", menu);
  await ctx.mouse(trigger.x, trigger.y, "click");
  await ctx.wait(400);
  const entry = await pointAt(ctx, role, item);
  await ctx.mouse(entry.x, entry.y, "click");
}

async function gather(ctx, lens) {
  await pick(ctx, "Gather by", "menuitemradio", lens);
  await ctx.wait(1600);
}

async function back(ctx) {
  const button = await pointAt(ctx, "button", "Back to Map");
  await ctx.mouse(button.x, button.y, "click");
  await ctx.wait(1400);
}

exports.run = async (ctx) => {
  const mine = [];
  for (let n = 0; n < 120; n++) {
    const family = n % FAMILIES.length;
    await ctx.seed.image({
      title: `${FAMILIES[family].name} ${Math.floor(n / FAMILIES.length) + 1}`,
      size: SIZES[(n * 7) % SIZES.length],
      colors: FAMILIES[family].colors,
    });
    mine.push(ctx.seed.saves.at(-1));
    topics.set(ctx.seed.saves.at(-1), family);
  }
  describe(mine);
  const { version } = await ctx.query("explore.layout", {});
  seedVectors(
    app.getPath("userData"),
    version,
    () => true,
    (id) => topics.get(id) ?? 0,
  );
  await ctx.navigate("/");
  await ctx.click('button[aria-label="Explore Library"]');
  await ctx.waitFor("[data-explore-ready]", 60_000);
  await ctx.wait(1500);

  if (theme === "light") {
    await ctx.record("lenses", async () => {
      for (const lens of ["Month", "Source", "Author", "Kind"]) {
        await gather(ctx, lens);
        await back(ctx);
      }
    });
    await ctx.record("filter", async () => {
      await pick(ctx, "Filter", "menuitemcheckbox", "Pinterest");
      await ctx.key("Escape");
      await ctx.wait(1200);
      await gather(ctx, "Kind");
      await ctx.wait(600);
      await back(ctx);
      await pick(ctx, "Filter", "menuitem", "Clear Filters");
      await ctx.wait(1200);
    });
  }

  await gather(ctx, "Month");
  await ctx.shot("month");
  await back(ctx);
  await pick(ctx, "Filter", "menuitemcheckbox", "Pinterest");
  await ctx.key("Escape");
  await ctx.wait(1200);
  await ctx.shot("filtered");
  await pick(ctx, "Filter", "menuitem", "Clear Filters");
  await ctx.wait(1000);

  /** Show in Explore lands on the Save and previews it beside its neighbours. */
  const target = mine[42];
  await ctx.navigate("/");
  await ctx.wait(500);
  await ctx.navigate(`/explore?focus=${target}`);
  await ctx.waitFor("[data-explore-neighbour]", 30_000);
  await ctx.wait(1500);
  const shown = await ctx.eval(
    `document.querySelector("[data-explore-focus]")?.getAttribute("aria-label") ?? null`,
  );
  const path = await ctx.eval("location.hash || location.pathname");
  console.log(`PROOF show in explore: ${shown} at ${path}`);
  /** The preview itself is on top: nothing, such as the Save's details, has opened over the map. */
  const onTop = await ctx.eval(`(() => {
    const card = document.querySelector("[data-explore-focus]");
    if (!card) return false;
    const box = card.getBoundingClientRect();
    return !!document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest("[data-explore-focus]");
  })()`);
  if (!onTop) {
    throw new Error("Show in Explore left the map");
  }
  const expected = `${FAMILIES[42 % FAMILIES.length].name} ${Math.floor(42 / FAMILIES.length) + 1}`;
  if (shown !== expected) {
    throw new Error(`Show in Explore focused ${shown}, not ${expected}`);
  }
  await ctx.shot("show-in-explore");
};
