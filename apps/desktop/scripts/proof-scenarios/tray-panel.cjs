/** Opens the real tray panel window against the proof Library and captures its bare transparent surface. */
const { readdirSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function trayPanelModule() {
  const chunks = path.join(__dirname, "../../out/main/chunks");
  const file = readdirSync(chunks).find((name) =>
    /^tray-panel-.*\.js$/.test(name),
  );
  if (!file) throw new Error("The built tray-panel chunk is missing");
  return import(pathToFileURL(path.join(chunks, file)).href);
}

exports.run = async (ctx) => {
  const { openTrayPanel } = await trayPanelModule();
  if (!openTrayPanel) {
    throw new Error("The built tray-panel chunk does not export openTrayPanel");
  }
  await openTrayPanel({ x: 900, y: 0, width: 24, height: 24 });
  const panel = await ctx.waitFor(() =>
    ctx
      .windows()
      .find((win) => win.webContents.getURL().includes("tray-panel.html")),
  );
  await ctx.waitFor('section[aria-label="Pond menu"]', 10_000, {
    window: panel,
  });
  await ctx.wait(500);
  const shot = (name, win) =>
    ctx.shot(name, {
      window: win,
      bare: true,
      frame: false,
    });
  await shot(`01-empty-${ctx.theme}`, panel);
  await ctx.query("queue.source.pause", { source: "web" });
  const added = await ctx.query("saves.quickAdd", {
    url: "https://example.com/keepsake",
  });
  if (!added.ok) throw new Error(added.error);
  await ctx.waitFor(async () => {
    const summary = await ctx.query("queue.summary", {});
    return summary.parked > 0;
  });
  panel.close();
  await ctx.waitFor(() => panel.isDestroyed());
  await openTrayPanel({ x: 900, y: 0, width: 24, height: 24 });
  const attentionPanel = await ctx.waitFor(() =>
    ctx
      .windows()
      .find(
        (win) =>
          win !== panel && win.webContents.getURL().includes("tray-panel.html"),
      ),
  );
  await ctx.waitFor('section[aria-label="Pond menu"]', 10_000, {
    window: attentionPanel,
  });
  await ctx.wait(500);
  await shot(`02-attention-${ctx.theme}`, attentionPanel);

  const paused = await ctx.eval(
    `window.pondTrayPanel.action({ kind: "set-paused", paused: true })`,
    { window: attentionPanel },
  );
  if (!paused?.paused) throw new Error("Pause did not reach the pipeline");
  await ctx.eval(
    `window.pondTrayPanel.action({ kind: "quick-capture" }); true`,
    { window: attentionPanel },
  );
  await ctx.waitFor(() =>
    ctx
      .windows()
      .some((win) => win.webContents.getURL().includes("quick-capture.html")),
  );
};
