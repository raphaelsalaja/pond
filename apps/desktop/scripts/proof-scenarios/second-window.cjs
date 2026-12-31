/** Opens a second Library in a window of its own from the switcher, then shows both windows. */
const { BrowserWindow } = require("electron");
const { mkdirSync } = require("node:fs");
const path = require("node:path");

/** True once the open Library fills the window again and takes input. */
const AT_REST = `(() => {
  const root = document.getElementById("root");
  return !document.querySelector("[data-library-switch], #boot")
    && !root.inert && !root.style.transform
    && !("libraryZoom" in document.documentElement.dataset);
})()`;

const RENDERED = `!!document.querySelector('[data-slot="window"]') && !!document.body.innerText.trim()`;

exports.run = async (ctx) => {
  const main = ctx.windowFor();
  const page = (code) => main.webContents.executeJavaScript(code, true);
  const atRest = (ms = 15_000) => ctx.waitFor(() => page(AT_REST), ms);
  const run = (name, params) =>
    void page(
      `window.pond.query(${JSON.stringify(name)}, ${JSON.stringify(params)})`,
    ).catch((/** @type {unknown} */ cause) =>
      console.log(`The reload ended ${name} early: ${String(cause)}`),
    );

  await ctx.navigate("/");
  await ctx.wait(1000);
  const first = await ctx.query("library.info", {});
  const folder = path.join(path.dirname(first.path), "Reading.pond");
  mkdirSync(folder, { recursive: true });

  /** A second Library with Saves of its own, made the way a person makes one. */
  run("library.createAt", { path: folder, name: "Reading" });
  await ctx.wait(3000);
  await atRest();
  /** Appearance is each Library's own setting, so the new one gets the theme being captured. */
  await ctx.query("settings.setPrefs", {
    setup: { version: 999 },
    preferences: { appearance: ctx.theme },
  });
  for (const [title, colors] of [
    ["Essay on Maps", ["#7c2d12", "#fdba74"]],
    ["Field Notes", ["#14532d", "#86efac"]],
    ["Reading List", ["#1e3a8a", "#93c5fd"]],
  ]) {
    await ctx.seed.image({ title, colors });
  }
  await ctx.wait(2500);
  run("library.switchTo", { path: first.path });
  await ctx.wait(3000);
  await atRest();

  await ctx.click(`button[aria-label=${JSON.stringify(first.name)}]`);
  await ctx.waitFor('[aria-label="Reading Actions"]');
  await ctx.click('[aria-label="Reading Actions"]');
  await ctx.wait(600);
  await ctx.shot("01-open-in-new-window");

  const before = new Set(BrowserWindow.getAllWindows());
  await page(`(() => {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (el) => el.textContent.trim() === "Open in New Window",
    );
    item.click();
  })()`);
  await ctx.waitFor(
    () => BrowserWindow.getAllWindows().some((win) => !before.has(win)),
    15_000,
  );
  const second = BrowserWindow.getAllWindows().find((win) => !before.has(win));
  await ctx.waitFor(
    () => second.webContents.executeJavaScript(RENDERED, true),
    20_000,
  );
  const [width, height] = main.getContentSize();
  second.setContentSize(width, height);
  await ctx.wait(2500);
  await ctx.shot("02-second-window", { window: second });
  await ctx.key("Escape");
  await ctx.wait(400);
  await ctx.shot("03-first-window");
};
