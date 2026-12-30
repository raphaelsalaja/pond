/**
 * Refresh from Source in the Downloads menu (#1612): seeds Saves whose harvest finished and whose media download ran out of attempts,
 * then opens the menu on one failed row, on a selection that mixes failed and canceled rows, and on a canceled row.
 */
const { readdirSync } = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const TABLE = '[aria-label="Downloads"] [data-viewport]';
const FAILED = [
  ["Tidepool field notes", "tidepool-field-notes"],
  ["Dune grass study", "dune-grass-study"],
  ["Glacier melt chart", "glacier-melt-chart"],
];
const CANCELED = ["Coral reef survey", "coral-reef-survey"];

function findIndex(directory) {
  const file = readdirSync(directory, { recursive: true }).find(
    (name) =>
      path.basename(path.dirname(name)) === "indexes" && name.endsWith(".db"),
  );
  if (!file) throw new Error("No Library index in the sandbox");
  return path.join(directory, file);
}

function seedFailedDownloads(sandbox) {
  const db = new Database(findIndex(sandbox));
  db.pragma("busy_timeout = 5000");
  const save = db.prepare(
    `INSERT INTO saves (id, source, source_id, url, title, media_type, raw_json, files, status, saved_at, created_at)
     VALUES (@id, 'web', @url, @url, @title, 'image', @rawJson, '[]', 'failed', @at, @at)`,
  );
  const task = db.prepare(
    `INSERT INTO tasks (id, save_id, source, op, status, attempts, max_attempts, last_error, failed_at, completed_at, created_at, updated_at)
     VALUES (@id, @saveId, 'web', @op, @status, @attempts, 3, @error, @failedAt, @completedAt, @at, @at)`,
  );
  db.transaction(() => {
    for (const [index, [title, slug]] of [...FAILED, CANCELED].entries()) {
      const canceled = title === CANCELED[0];
      const at = Date.now() - index * 60_000;
      const id = `01PROOFREFRESH00000000000${String(index + 1).padStart(2, "0")}`;
      const url = `https://example.com/${slug}`;
      save.run({
        id,
        url,
        title,
        at,
        rawJson: JSON.stringify({
          capture: {
            id: url,
            source: "web",
            url,
            title,
            media: [
              { url: `https://example.com/${slug}/cover.jpg`, type: "image" },
            ],
          },
          extractorId: "web",
          extractedAt: new Date(at).toISOString(),
        }),
      });
      task.run({
        id: `${id}H`,
        saveId: id,
        op: "harvest_metadata",
        status: "done",
        attempts: 1,
        error: null,
        failedAt: null,
        completedAt: at,
        at,
      });
      task.run({
        id: `${id}B`,
        saveId: id,
        op: "fetch_blobs",
        status: canceled ? "cancelled" : "dead",
        attempts: canceled ? 0 : 3,
        error: canceled
          ? null
          : `TerminalError: fetch-blobs: 404 for https://example.com/${slug}/cover.jpg`,
        failedAt: at,
        completedAt: null,
        at,
      });
    }
  })();
  db.close();
}

exports.run = async (ctx) => {
  seedFailedDownloads(ctx.sandbox);

  const rowPoint = (title) =>
    ctx.eval(`(() => {
      const row = [...document.querySelectorAll(${JSON.stringify(`${TABLE} [role="row"]`)})].find(
        (node) => node.textContent.includes(${JSON.stringify(title)}),
      );
      if (!row) return null;
      const r = row.getBoundingClientRect();
      return { x: Math.round(r.left + 220), y: Math.round(r.top + r.height / 2) };
    })()`);
  const menuLabels = () =>
    ctx.eval(
      `[...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent.trim())`,
    );
  const openMenu = async (point) => {
    await ctx.mouse(point.x, point.y, "click", { button: "right" });
    await ctx.waitFor('[role="menu"]');
    await ctx.wait(500);
  };
  const closeMenu = async () => {
    await ctx.key("Escape");
    await ctx.waitFor(
      async () =>
        !(await ctx.eval(`!!document.querySelector('[role="menu"]')`)),
    );
    await ctx.wait(300);
  };

  await ctx.navigate("/downloads");
  const failed = await ctx.waitFor(() => rowPoint(FAILED[0][0]), 20_000);
  await ctx.wait(1000);

  await openMenu(failed);
  if (!(await menuLabels()).includes("Refresh from Source")) {
    throw new Error("A failed download with a link has no Refresh from Source");
  }
  await ctx.shot(`01-failed-download-${ctx.theme}`);
  await closeMenu();

  const canceled = await ctx.waitFor(() => rowPoint(CANCELED[0]));
  await ctx.mouse(failed.x, failed.y, "click");
  const second = await rowPoint(FAILED[1][0]);
  await ctx.mouse(second.x, second.y, "click", { modifiers: ["meta"] });
  await ctx.mouse(canceled.x, canceled.y, "click", { modifiers: ["meta"] });
  await ctx.wait(300);
  await openMenu(second);
  const mixed = await menuLabels();
  if (
    !mixed.includes("Retry Selected") ||
    !mixed.includes("Refresh from Source")
  ) {
    throw new Error(`The mixed selection menu reads ${mixed.join(", ")}`);
  }
  await ctx.shot(`02-mixed-selection-${ctx.theme}`);
  await closeMenu();

  await ctx.mouse(canceled.x, canceled.y, "click");
  await openMenu(canceled);
  if ((await menuLabels()).includes("Refresh from Source")) {
    throw new Error("A canceled download offers Refresh from Source");
  }
  await ctx.shot(`03-canceled-download-${ctx.theme}`);
  await closeMenu();

  const third = await rowPoint(FAILED[2][0]);
  await ctx.mouse(third.x, third.y, "click");
  await openMenu(third);
  const item = await ctx.eval(`(() => {
    const node = [...document.querySelectorAll('[role="menuitem"]')].find(
      (entry) => entry.textContent.trim() === "Refresh from Source",
    );
    const r = node.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  await ctx.mouse(item.x, item.y, "click");
  const db = new Database(findIndex(ctx.sandbox), { readonly: true });
  const harvest = db.prepare(
    "SELECT generation_id AS generation FROM tasks WHERE save_id = ? AND op = 'harvest_metadata'",
  );
  const saveId = "01PROOFREFRESH0000000000003";
  await ctx.waitFor(() => Boolean(harvest.get(saveId)?.generation), 15_000);
  db.close();
  await ctx.wait(600);
  await ctx.shot(`04-harvesting-again-${ctx.theme}`);
};
