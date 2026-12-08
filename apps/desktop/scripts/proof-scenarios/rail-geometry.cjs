/** Goes Sources → Canvas on a cold window and logs, every animation frame, which page shows and whether the Sidebar column is still open. */
const { writeFileSync } = require("node:fs");
const path = require("node:path");

const PROBE = `(() => {
  const visible = (el) => Boolean(el && el.checkVisibility());
  const frames = [];
  window.__railFrames = frames;
  const started = performance.now();
  const tick = () => {
    const sidebar = document.querySelector('aside[aria-label="Sidebar"]');
    const sidebarWidth = visible(sidebar) ? Math.round(sidebar.getBoundingClientRect().width) : 0;
    const sources = [...document.querySelectorAll('[aria-label="Sources"], h1, h2, h3, h4')].some(
      (el) => visible(el) && (el.matches('[aria-label="Sources"]') || el.textContent === "Watch a Folder"),
    );
    const canvas = [...document.querySelectorAll("button")].some((b) => b.textContent === "New Canvas" && visible(b));
    frames.push({
      ms: Math.round(performance.now() - started),
      page: canvas ? "Canvas" : sources ? "Sources" : "none",
      sidebarWidth,
    });
    if (frames.length < 120) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

exports.run = async (ctx) => {
  await ctx.navigate("/sources");
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("h1, h2, h3, h4, [aria-label=Sources]")].some((el) => el.checkVisibility() && (el.matches("[aria-label=Sources]") || el.textContent === "Watch a Folder"))`,
    ),
  );
  await ctx.wait(800);
  await ctx.shot("01-sources");
  const win = ctx.windowFor();
  /** A cold machine: slow the renderer so the code-split Canvas route stays pending for a few frames. */
  win.webContents.debugger.attach("1.3");
  await win.webContents.debugger.sendCommand("Emulation.setCPUThrottlingRate", {
    rate: 6,
  });
  await ctx.record(
    "02-sources-to-canvas",
    async () => {
      await ctx.wait(300);
      await ctx.eval(PROBE);
      const point = await ctx.eval(`(() => {
      const button = [...document.querySelectorAll('nav[aria-label="Sidebar Sections"] button')].find(
        (b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes("Canvases"),
      );
      const r = button.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
      await ctx.mouse(point.x, point.y, "click");
      await ctx.wait(2500);
    },
    { fps: 60 },
  );
  await win.webContents.debugger.sendCommand("Emulation.setCPUThrottlingRate", {
    rate: 1,
  });
  const frames = await ctx.eval("window.__railFrames");
  writeFileSync(
    path.join(ctx.out, "frames.json"),
    JSON.stringify(frames, null, 2),
  );
  const changes = frames.filter(
    (frame, index) =>
      index === 0 ||
      frame.page !== frames[index - 1].page ||
      frame.sidebarWidth !== frames[index - 1].sidebarWidth,
  );
  console.log("rail-geometry:", JSON.stringify(changes));
  await ctx.shot("03-canvas");
};
