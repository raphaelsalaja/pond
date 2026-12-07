/** Pure helpers for the Library benchmark: CPU over a window, and the table it prints. */

const SCENARIOS = [
  ["window-closed", "Idle, window closed"],
  ["window-open", "Idle, window open"],
  ["browsing", "Browsing"],
  ["previews", "Media previews"],
];

/**
 * Share of one core the app used between two `app.getAppMetrics()` readings, as a percent.
 * `cumulativeCPUUsage` is CPU seconds since each process started; a process that started
 * inside the window counts from zero, and one that exited is left out.
 */
function cpuPercent(before, after, elapsedMs) {
  if (!(elapsedMs > 0)) return 0;
  const start = new Map(
    before.map((metric) => [metric.pid, metric.cpu.cumulativeCPUUsage ?? 0]),
  );
  let seconds = 0;
  for (const metric of after) {
    const used =
      (metric.cpu.cumulativeCPUUsage ?? 0) - (start.get(metric.pid) ?? 0);
    if (used > 0) seconds += used;
  }
  return Math.round((seconds / (elapsedMs / 1000)) * 1000) / 10;
}

/** Thousands separators, so 50000 reads as 50,000 in the table. */
function count(value) {
  return value.toLocaleString("en-US");
}

function cell(scenario) {
  if (!scenario) return "–";
  return `${scenario.memoryMB.toFixed(0)} MB · ${scenario.cpuPercent.toFixed(1)}%`;
}

/** One row per scenario, one column per Library size: total memory, then CPU as a share of one core. */
function formatTable(runs) {
  const sorted = [...runs].sort((a, b) => a.saves - b.saves);
  const header = [
    "Scenario",
    ...sorted.map((run) => `${count(run.saves)} Saves`),
  ];
  const rows = SCENARIOS.map(([key, label]) => [
    label,
    ...sorted.map((run) => cell(run.scenarios[key])),
  ]);
  const widths = header.map((_, column) =>
    Math.max(...[header, ...rows].map((row) => row[column].length)),
  );
  const line = (row) =>
    `| ${row.map((value, column) => value.padEnd(widths[column])).join(" | ")} |`;
  return [
    line(header),
    `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`,
    ...rows.map(line),
  ].join("\n");
}

module.exports = { cpuPercent, formatTable };
