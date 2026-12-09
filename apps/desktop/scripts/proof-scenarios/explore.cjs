/**
 * Opens Explore from the rail, full page, on a circle of Saves. Sweeps the pointer so the lens swells the cards under
 * it, zooms in to show the cards standing out in 3D, then works Organize's panels: Change the Shape (figures, Flat and
 * 3D), Sort Images (Color into Many Groups) and Align Groups (Grid, Rings, by Title). Hovers a group to frame it, clicks
 * to zoom in to it, searches the map, and opens a Save on its own page with See Similar and Open.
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
    const rect = scene.drawnRect(card);
    return { x: bounds.left + rect.left + rect.width / 2, y: bounds.top + rect.top + rect.height / 2 };
  })()`);
}

/** Moves the pointer from one window point to another in `steps` real moves, a frame apart. */
async function sweep(ctx, from, to, steps) {
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    await ctx.mouse(
      Math.round(from.x + (to.x - from.x) * t),
      Math.round(from.y + (to.y - from.y) * t),
    );
  }
}

/** A window point `fx`, `fy` of the way across Explore's canvas. */
async function canvasPoint(ctx, fx, fy) {
  return ctx.eval(`(() => {
    const r = document.querySelector("[data-explore-canvas]").getBoundingClientRect();
    return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} };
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

/** The window point at the middle of group `group`'s frame. */
async function groupPoint(ctx, group) {
  return ctx.eval(`(() => {
    const r = document.querySelector("[data-explore-canvas]").getBoundingClientRect();
    const g = window.pondExplore.groupRect(${group});
    return g ? { x: r.left + g.left + g.width / 2, y: r.top + g.top + g.height / 2 } : null;
  })()`);
}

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
  const organize = async (panel) => {
    await ctx.click('button[aria-label="Organize"]');
    await ctx.wait(600);
    if (panel) {
      await press(ctx, panel);
      await ctx.wait(500);
    }
  };
  const close = async () => {
    await ctx.key("Escape");
    await ctx.wait(500);
  };
  const zoomIn = async (times) => {
    await ctx.eval(
      `(() => { const s = window.pondExplore; const f = s.fit(); s.setCamera({ ...f, zoom: f.zoom * ${times} }); return true; })()`,
    );
    await ctx.wait(1200);
  };

  if (theme === "light") {
    await ctx.record("explore", async () => {
      await ctx.wait(500);
      await open();
      await sweep(
        ctx,
        await canvasPoint(ctx, 0.3, 0.35),
        await canvasPoint(ctx, 0.7, 0.65),
        90,
      );
      await ctx.wait(400);
      const card = await middleCard(ctx);
      await pinch(ctx, card, 14, -6);
      await ctx.wait(600);
      await sweep(ctx, card, { x: card.x - 200, y: card.y + 60 }, 40);
      await ctx.wait(400);
      await ctx.key("0");
      await ctx.wait(1000);
      await organize("Change the Shape");
      for (const figure of ["Square", "Ellipse", "Circle"]) {
        await press(ctx, figure);
        await ctx.wait(1100);
      }
      await press(ctx, "Back");
      await press(ctx, "Sort Images");
      await ctx.wait(400);
      await press(ctx, "Color");
      await ctx.wait(1200);
      await press(ctx, "Many Groups");
      await ctx.wait(1500);
      await press(ctx, "Back");
      await press(ctx, "Align Groups");
      await ctx.wait(400);
      for (const layout of ["Grid", "Rings", "Horizontal"]) {
        await press(ctx, layout);
        await ctx.wait(1300);
      }
      await close();
      const group = await groupPoint(ctx, 0);
      await sweep(ctx, await canvasPoint(ctx, 0.5, 0.95), group, 40);
      await ctx.wait(700);
      await ctx.mouse(group.x, group.y, "click");
      await ctx.wait(1500);
      await ctx.key("0");
      await ctx.wait(900);
      await organize("Sort Images");
      await press(ctx, "Meaning");
      await ctx.wait(1200);
      await close();
      await ctx.click('input[aria-label="Search the map"]');
      await ctx.type("Study 1");
      await ctx.key("Enter");
      await ctx.wait(1800);
      const found = await middleCard(ctx);
      await ctx.mouse(found.x, found.y);
      await ctx.wait(400);
      await ctx.mouse(found.x, found.y, "click");
      await ctx.wait(1600);
      await press(ctx, "Back");
      await ctx.wait(900);
      await ctx.click('button[aria-label="Show Every Save"]');
      await ctx.wait(1500);
    });
  } else {
    await open();
  }

  /** Off the map, so the first shot shows the figure with no lens. */
  await ctx.mouse(4, 4);
  await ctx.eval(fitAll);
  await ctx.wait(1500);
  await ctx.shot("circle");
  const rest = await canvasPoint(ctx, 0.42, 0.4);
  await sweep(ctx, await canvasPoint(ctx, 0.3, 0.3), rest, 20);
  await ctx.wait(900);
  await ctx.shot("lens");

  await ctx.mouse(4, 4);
  await zoomIn(5);
  await ctx.shot("depth");
  await ctx.eval(fitAll);

  await organize();
  await ctx.shot("organize-menu", { frame: false });
  await press(ctx, "Change the Shape");
  await ctx.wait(500);
  await ctx.shot("organize-shape", { frame: false });
  await press(ctx, "Square");
  await ctx.wait(1400);
  await close();
  await ctx.shot("square");
  await organize("Sort Images");
  await press(ctx, "Color");
  await ctx.wait(400);
  await press(ctx, "Many Groups");
  await ctx.wait(1400);
  await ctx.shot("organize-sort", { frame: false });
  await press(ctx, "Back");
  await press(ctx, "Align Groups");
  await ctx.wait(500);
  await press(ctx, "Grid");
  await ctx.wait(1500);
  await ctx.shot("organize-align", { frame: false });
  await close();
  await ctx.eval(fitAll);
  await ctx.wait(1000);
  const group = await groupPoint(ctx, 0);
  await sweep(ctx, await canvasPoint(ctx, 0.5, 0.95), group, 20);
  await ctx.wait(900);
  await ctx.shot("group-hover", { frame: false });
  await organize("Change the Shape");
  await press(ctx, "Circle");
  await press(ctx, "Back");
  await press(ctx, "Sort Images");
  await press(ctx, "One Group");
  await press(ctx, "Meaning");
  await ctx.wait(1400);
  await close();

  await organize("Change the Shape");
  await press(ctx, "Custom");
  await ctx.wait(500);
  const pad = await ctx.eval(`(() => {
    const r = document.querySelector('canvas[aria-label="Draw a shape"]').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  })()`);
  /** A heart, as two arcs meeting in a point, filled in with a few strokes. */
  const heart = (t) => ({
    x: pad.x + pad.w * (0.5 + 0.026 * 16 * Math.sin(t) ** 3),
    y:
      pad.y +
      pad.h *
        (0.45 -
          0.026 *
            (13 * Math.cos(t) -
              5 * Math.cos(2 * t) -
              2 * Math.cos(3 * t) -
              Math.cos(4 * t))),
  });
  for (const shrink of [1, 0.75, 0.5, 0.25]) {
    const at = (t) => {
      const p = heart(t);
      return {
        x: pad.x + pad.w / 2 + (p.x - pad.x - pad.w / 2) * shrink,
        y: pad.y + pad.h * 0.45 + (p.y - pad.y - pad.h * 0.45) * shrink,
      };
    };
    const first = at(0);
    await ctx.mouse(first.x, first.y, "move");
    await ctx.mouse(first.x, first.y, "down");
    for (let i = 1; i <= 48; i++) {
      const p = at((i / 48) * Math.PI * 2);
      await ctx.mouse(p.x, p.y, "move");
    }
    await ctx.mouse(first.x, first.y, "up");
  }
  await ctx.wait(400);
  await ctx.shot("organize-custom", { frame: false });
  await press(ctx, "Use Shape");
  await ctx.wait(1600);
  await close();
  await ctx.mouse(4, 4);
  await ctx.eval(fitAll);
  await ctx.wait(1200);
  await ctx.shot("custom");
  await organize("Change the Shape");
  await press(ctx, "Circle");
  await ctx.wait(1200);
  await close();

  await ctx.click('input[aria-label="Search the map"]');
  await ctx.type("Study 2");
  await ctx.key("Enter");
  await ctx.wait(2000);
  await ctx.mouse(4, 4);
  await ctx.wait(600);
  await ctx.shot("search", { frame: false });

  const pick = await middleCard(ctx);
  await ctx.mouse(pick.x, pick.y, "click");
  await ctx.wait(1500);
  await ctx.shot("card");
  await press(ctx, "Open");
  await ctx.wait(1800);
  await ctx.shot("detail");
};
