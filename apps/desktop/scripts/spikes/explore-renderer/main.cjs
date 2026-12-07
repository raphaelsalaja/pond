/**
 * Electron main process for one run of the Explore renderer spike, launched by `run.mjs`.
 * Opens a 1440×900 window with Pond's renderer settings and Chromium memory switches, runs each scenario through
 * `window.spike.run`, and samples per-process memory with the Library benchmark's metrics module after each one.
 */
const { app, BrowserWindow, net, protocol, screen } = require("electron");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const nodePath = require("node:path");
const { pathToFileURL } = require("node:url");
const { footprintTotals, snapshot } = require("../../benchmark/metrics.cjs");

const renderer = process.env.SPIKE_RENDERER ?? "webgl";
const cards = Number(process.env.SPIKE_CARDS ?? 5000);
const budget = Number(process.env.SPIKE_BUDGET_MB ?? 256);
const output = process.env.SPIKE_OUTPUT;
const interactive = process.env.SPIKE_INTERACTIVE === "1";

/** A throwaway profile, so the spike never touches another app's userData. */
const scratch = mkdtempSync(nodePath.join(tmpdir(), "pond-explore-spike-"));
app.setPath("userData", scratch);
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

/** Same values as `src/main/lib/chromium-memory.ts`, so GPU and Skia caches are as tight as in Pond. */
app.commandLine.appendSwitch("force-gpu-mem-available-mb", "512");
app.commandLine.appendSwitch(
  "skia-resource-cache-limit-mb",
  process.env.SPIKE_SKIA_CACHE_MB ?? "96",
);
app.commandLine.appendSwitch("force-gpu-mem-discardable-limit-mb", "128");
app.commandLine.appendSwitch("enable-features", "kMemoryPurgeOnFreeze");
/** Keep frames coming if another window covers this one while it runs. */
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "spike",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

function fail(error) {
  console.error(error);
  app.exit(1);
}
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);

async function measure(win) {
  /** The page builds its thumbnail pool behind a top-level await, after the load event. */
  const info = await win.webContents.executeJavaScript(
    `new Promise((resolve, reject) => {
      const poll = () => window.spike ? window.spike.ready().then(resolve, reject) : setTimeout(poll, 100);
      poll();
    })`,
  );
  info.gpuFeatures = app.getGPUFeatureStatus();
  /** Memory with the pool built and the first screen drawn, before any scenario decodes anything. */
  const base = snapshot();
  info.baseline = {
    workingSet: base.totals,
    footprint: await footprintTotals(base.processes, scratch),
  };
  const scenarios = await win.webContents.executeJavaScript(
    "window.spike.scenarios",
  );
  const results = [];
  for (const name of scenarios) {
    const result = await win.webContents.executeJavaScript(
      `window.spike.run(${JSON.stringify(name)})`,
    );
    if (process.env.SPIKE_SHOTS) {
      const image = await win.webContents.capturePage();
      writeFileSync(
        nodePath.join(
          process.env.SPIKE_SHOTS,
          `${renderer}-${cards}-${name}.png`,
        ),
        image.toPNG(),
      );
    }
    const { totals, processes } = snapshot();
    const footprint = await footprintTotals(processes, scratch);
    result.memory = { workingSet: totals, footprint };
    results.push(result);
    console.error(
      `${renderer} ${cards}: ${name} p50 ${result.p50} p95 ${result.p95} p99 ${result.p99} dropped ${result.droppedPct}%`,
    );
  }
  writeFileSync(output, JSON.stringify({ info, results }, null, 2));
}

app.whenReady().then(async () => {
  const root = nodePath.join(__dirname);
  protocol.handle("spike", (request) => {
    const { pathname } = new URL(request.url);
    const file = nodePath.join(root, decodeURIComponent(pathname));
    if (!file.startsWith(root)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  /** On the main display, where its refresh rate and scale factor are the ones a user sees. */
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    x: workArea.x + Math.max(0, workArea.width - 1440),
    y: workArea.y,
    show: false,
    useContentSize: true,
    backgroundColor: "#101012",
    title: "Explore renderer spike",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.on("console-message", ({ level, message }) => {
    if (level === "error" || level === "warning") console.error(message);
  });
  const query = new URLSearchParams({
    renderer,
    cards: String(cards),
    budget: String(budget),
    decoders: process.env.SPIKE_DECODERS ?? "16",
  });
  if (interactive) query.set("interactive", "");
  await win.loadURL(`spike://app/index.html?${query}`);
  if (interactive) {
    win.show();
    win.on("closed", () => app.quit());
    return;
  }
  /** Shown without focus, so the run never takes the keyboard from whatever the user is doing. */
  win.showInactive();
  await measure(win);
  win.destroy();
  app.quit();
}, fail);
