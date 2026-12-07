/** Per-process memory readings from the app's main process, shared by the memory smoke and the Library benchmark. */
const { app } = require("electron");
const { execFile } = require("node:child_process");
const { readFile } = require("node:fs/promises");
const { promisify } = require("node:util");
const nodePath = require("node:path");

const CATEGORIES = {
  Browser: "browser",
  GPU: "gpu",
  Tab: "renderer",
  Utility: "utility",
};

/** Electron reports process memory in kilobytes. */
const toMB = (kilobytes) => Math.round((kilobytes / 1024) * 10) / 10;

function snapshot() {
  const totals = {
    browser: 0,
    gpu: 0,
    renderer: 0,
    utility: 0,
    other: 0,
    total: 0,
  };
  const processes = app.getAppMetrics().map((metric) => {
    const kilobytes = metric.memory.workingSetSize;
    totals[CATEGORIES[metric.type] ?? "other"] += kilobytes;
    totals.total += kilobytes;
    return {
      pid: metric.pid,
      type: metric.type,
      name: metric.serviceName || metric.name,
      workingSetMB: toMB(kilobytes),
      privateMB:
        metric.memory.privateBytes === undefined
          ? undefined
          : toMB(metric.memory.privateBytes),
    };
  });
  return { totals, processes };
}

/**
 * macOS working set is RSS, which counts shared framework pages and reclaimable memory; Activity Monitor shows the physical footprint.
 * `footprint` takes a few hundred milliseconds, so it runs off the main thread rather than blocking the app being measured.
 */
async function footprintTotals(processes, scratch) {
  if (process.platform !== "darwin") {
    return undefined;
  }
  const file = nodePath.join(scratch, "footprint.json");
  try {
    await promisify(execFile)(
      "/usr/bin/footprint",
      [
        "-j",
        file,
        "--noCategories",
        ...processes.flatMap((entry) => ["-p", String(entry.pid)]),
      ],
      { timeout: 30_000 },
    );
    const report = JSON.parse(await readFile(file, "utf8"));
    const byPid = new Map(
      report.processes.map((entry) => [entry.pid, entry.footprint]),
    );
    const totals = Object.fromEntries(
      [...new Set(Object.values(CATEGORIES)), "other", "total"].map((key) => [
        key,
        0,
      ]),
    );
    for (const entry of processes) {
      const bytes = byPid.get(entry.pid);
      if (bytes === undefined) continue;
      entry.footprintMB = toMB(bytes / 1024);
      totals[CATEGORIES[entry.type] ?? "other"] += bytes / 1024;
      totals.total += bytes / 1024;
    }
    return Object.fromEntries(
      Object.entries(totals).map(([key, value]) => [key, toMB(value)]),
    );
  } catch (error) {
    console.error("footprint unavailable", error);
    return undefined;
  }
}

module.exports = { footprintTotals, snapshot, toMB };
