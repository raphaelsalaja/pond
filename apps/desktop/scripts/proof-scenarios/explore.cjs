/** Opens Explore from the Library, then pans with a fling, zooms, steps with the keys and previews a card in place. */
const theme =
  process.argv.find((arg) => arg.startsWith("--theme="))?.slice(8) ?? "light";

const PALETTES = [
  ["#155e75", "#a5f3fc"],
  ["#9a3412", "#fed7aa"],
  ["#14532d", "#bbf7d0"],
  ["#4c1d95", "#ddd6fe"],
  ["#1f2937", "#e5e7eb"],
  ["#a16207", "#fef08a"],
  ["#9f1239", "#fecdd3"],
  ["#1e3a8a", "#bfdbfe"],
];
const SIZES = [
  [1400, 1000],
  [1000, 1300],
  [1200, 1200],
  [1600, 900],
  [900, 1400],
];

/** The window point at the centre of the card nearest the middle of the map. */
async function middleCard(ctx) {
  return ctx.eval(`(() => {
    const scene = window.pondExplore;
    const canvas = document.querySelector("[data-explore-canvas]");
    const bounds = canvas.getBoundingClientRect();
    const card = scene.nearestCard(bounds.width / 2, bounds.height / 2, bounds.width);
    const rect = scene.cardRect(card);
    return { x: bounds.left + rect.left + rect.width / 2, y: bounds.top + rect.top + rect.height / 2 };
  })()`);
}

async function mapCentre(ctx) {
  return ctx.eval(`(() => {
    const bounds = document.querySelector("[data-explore-canvas]").getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  })()`);
}

async function drag(ctx, from, by, ms) {
  const steps = Math.max(2, Math.round(ms / 16));
  await ctx.mouse(from.x, from.y, "move");
  await ctx.mouse(from.x, from.y, "down");
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await ctx.mouse(from.x + by.x * k, from.y + by.y * k, "move", {
      modifiers: ["leftButtonDown"],
    });
  }
  await ctx.mouse(from.x + by.x, from.y + by.y, "up");
}

async function pinch(ctx, at, ticks, deltaY) {
  for (let i = 0; i < ticks; i++) {
    ctx.main.webContents.sendInputEvent({
      type: "mouseWheel",
      x: Math.round(at.x),
      y: Math.round(at.y),
      deltaX: 0,
      deltaY,
      modifiers: ["control"],
    });
    await ctx.wait(16);
  }
}

exports.run = async (ctx) => {
  for (let i = 0; i < 72; i++) {
    await ctx.seed.image({
      title: `Study ${i + 1}`,
      size: SIZES[i % SIZES.length],
      colors: PALETTES[(i * 3) % PALETTES.length],
    });
  }
  await ctx.navigate("/");
  await ctx.waitFor('button[aria-label="Explore Library"]', 30_000);
  await ctx.wait(800);

  const open = async () => {
    await ctx.click('button[aria-label="Explore Library"]');
    await ctx.waitFor("[data-explore-ready]", 60_000);
    await ctx.wait(1200);
  };

  if (theme === "light") {
    await ctx.record("explore", async () => {
      await ctx.wait(500);
      await open();
      const centre = await mapCentre(ctx);
      await drag(ctx, centre, { x: -150, y: -60 }, 320);
      await ctx.wait(1300);
      const target = await middleCard(ctx);
      await pinch(ctx, target, 14, 6);
      await ctx.wait(800);
      await ctx.key("=");
      await ctx.wait(900);
      await ctx.key("Right");
      await ctx.wait(800);
      const card = await middleCard(ctx);
      await ctx.mouse(card.x, card.y, "click");
      await ctx.wait(1800);
      await ctx.key("Escape");
      await ctx.wait(900);
      await ctx.key("0");
      await ctx.wait(1400);
    });
  } else {
    await open();
  }

  await ctx.eval(
    "window.pondExplore.setCamera(window.pondExplore.fit()); true",
  );
  await ctx.wait(1500);
  await ctx.shot("explore");
  await ctx.eval(
    "(() => { const s = window.pondExplore; const f = s.fit(); s.setCamera({ ...f, zoom: f.zoom * 2.5 }); return true; })()",
  );
  await ctx.wait(1500);
  const card = await middleCard(ctx);
  await ctx.mouse(card.x, card.y, "click");
  await ctx
    .waitFor("[data-explore-focus] img, [data-explore-focus] canvas", 10_000)
    .catch(() => undefined);
  await ctx.wait(1500);
  await ctx.shot("focus");
};
