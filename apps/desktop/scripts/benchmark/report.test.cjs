const assert = require("node:assert/strict");
const { test } = require("node:test");
const { cpuPercent, formatTable } = require("./report.cjs");

const scenario = (memoryMB, cpu) => ({ memoryMB, cpuPercent: cpu });
const metric = (pid, seconds) => ({
  pid,
  cpu: { cumulativeCPUUsage: seconds },
});

void test("cpuPercent sums CPU seconds across processes over the window", () => {
  const before = [metric(1, 10), metric(2, 4)];
  const after = [metric(1, 10.5), metric(2, 4.25)];
  assert.equal(cpuPercent(before, after, 5000), 15);
});

void test("cpuPercent counts a process that started in the window from zero and drops one that exited", () => {
  const before = [metric(1, 2), metric(3, 50)];
  const after = [metric(1, 2.2), metric(4, 0.3)];
  assert.equal(cpuPercent(before, after, 1000), 50);
});

void test("cpuPercent is zero for an empty window", () => {
  assert.equal(cpuPercent([], [metric(1, 1)], 0), 0);
});

void test("formatTable puts sizes in columns, smallest first, and marks a missing scenario", () => {
  const table = formatTable([
    {
      saves: 50_000,
      scenarios: {
        "window-closed": scenario(310.4, 0.2),
        "window-open": scenario(620, 1),
        browsing: scenario(900, 45.25),
      },
    },
    {
      saves: 100,
      scenarios: {
        "window-closed": scenario(200, 0),
        "window-open": scenario(400, 0.5),
        browsing: scenario(500, 30),
        previews: scenario(550, 20),
      },
    },
  ]);
  const lines = table.split("\n");
  assert.match(lines[0], /^\| Scenario +\| 100 Saves +\| 50,000 Saves +\|$/);
  assert.match(
    lines[2],
    /Idle, window closed \| 200 MB · 0\.0% +\| 310 MB · 0\.2% +\|/,
  );
  assert.match(lines[5], /Media previews +\| 550 MB · 20\.0% \| – +\|/);
  assert.equal(new Set(lines.map((line) => line.length)).size, 1);
});
