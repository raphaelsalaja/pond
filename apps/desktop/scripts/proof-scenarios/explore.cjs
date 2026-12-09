/**
 * Opens Explore from the rail on a spiral of Saves, zooms in, changes the figure through Organize, sorts by colour into
 * one spiral and then into many groups, and opens a Save's details with a click.
 */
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
const SAVES = 240;

/** The window point at the centre of the card nearest the middle of Explore. */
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

/** Clicks the button whose text is `text`, with real input. */
async function press(ctx, text) {
  const at = await ctx.eval(`(() => {
    const button = [...document.querySelectorAll("button")].find(
      (el) => el.textContent.trim() === ${JSON.stringify(text)},
    );
    if (!button) return null;
    const r = button.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!at) throw new Error(`No button reads ${text}`);
  await ctx.mouse(at.x, at.y, "click");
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

const fitAll = "window.pondExplore.setCamera(window.pondExplore.fit()); true";

exports.run = async (ctx) => {
  for (let i = 0; i < SAVES; i++) {
    await ctx.seed.image({
      title: `Study ${i + 1}`,
      size: SIZES[i % SIZES.length],
      colors: PALETTES[(i * 3 + Math.floor(i / 7)) % PALETTES.length],
    });
  }
  await ctx.navigate("/");
  await ctx.waitFor('nav button[aria-label="Explore"]', 30_000);
  /** Each Save's colour comes from its blurhash, which the pipeline writes but a manual Save skips. */
  await ctx.eval('window.pond.query("saves.backfillColors").then(() => true)');
  await ctx.wait(800);

  const open = async () => {
    await ctx.click('nav button[aria-label="Explore"]');
    await ctx.waitFor("[data-explore-ready]", 60_000);
    await ctx.wait(1500);
  };
  const organize = async () => {
    await ctx.click('button[aria-label="Organize"]');
    await ctx.wait(700);
  };
  const close = async () => {
    await ctx.key("Escape");
    await ctx.wait(500);
  };

  if (theme === "light") {
    await ctx.record("explore", async () => {
      await ctx.wait(500);
      await open();
      const card = await middleCard(ctx);
      await pinch(ctx, card, 12, -6);
      await ctx.wait(900);
      await ctx.key("0");
      await ctx.wait(1000);
      await organize();
      for (const figure of ["Circle", "Square", "Ellipse", "Spiral"]) {
        await press(ctx, figure);
        await ctx.wait(1300);
      }
      await press(ctx, "Color");
      await ctx.wait(1500);
      await press(ctx, "Many Groups");
      await ctx.wait(1700);
      await press(ctx, "One Group");
      await ctx.wait(1300);
      await press(ctx, "Meaning");
      await ctx.wait(1300);
      await close();
      const pick = await middleCard(ctx);
      await ctx.mouse(pick.x, pick.y, "click");
      await ctx.wait(2000);
      await ctx.key("Escape");
      await ctx.wait(1200);
    });
  } else {
    await open();
  }

  await ctx.eval(fitAll);
  await ctx.wait(1500);
  await ctx.shot("spiral");

  await organize();
  await ctx.shot("organize");
  for (const figure of ["Circle", "Square"]) {
    await press(ctx, figure);
    await ctx.wait(1400);
    await ctx.shot(figure.toLowerCase());
  }
  await press(ctx, "Spiral");
  await press(ctx, "Color");
  await ctx.wait(1400);
  await close();
  await ctx.eval(fitAll);
  await ctx.wait(1200);
  await ctx.shot("color-spiral");
  await organize();
  await press(ctx, "Many Groups");
  await ctx.wait(1600);
  await close();
  await ctx.wait(800);
  await ctx.shot("color-groups");
  await organize();
  await press(ctx, "One Group");
  await press(ctx, "Meaning");
  await ctx.wait(1400);
  await close();

  await ctx.eval(
    "(() => { const s = window.pondExplore; const f = s.fit(); s.setCamera({ ...f, zoom: f.zoom * 3 }); return true; })()",
  );
  await ctx.wait(1500);
  const pick = await middleCard(ctx);
  await ctx.mouse(pick.x, pick.y, "click");
  await ctx.wait(2000);
  await ctx.shot("detail");
};
