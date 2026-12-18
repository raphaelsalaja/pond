/** The Library and Downloads scrollbars (#1288): each list at rest, then a drag to its end, past the first page. */
const { readdirSync } = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const SAVES = 800;
const DOWNLOADS = 2000;
const LIBRARY = "[data-library-grid-viewport]";
const TABLE = '[aria-label="Downloads"] [data-viewport]';
const PALETTE = [
  ["#0f766e", "#99f6e4"],
  ["#b45309", "#fde68a"],
  ["#1e1b4b", "#818cf8"],
  ["#be123c", "#fecdd3"],
  ["#3f6212", "#d9f99d"],
  ["#0c4a6e", "#e0f2fe"],
];
const SIZES = [
  [1600, 1000],
  [1000, 1400],
  [1200, 1200],
  [1600, 900],
];
const SUBJECTS = ["Tidepool", "Dune", "Nightfall", "Coral", "Moss", "Glacier"];

function findIndex(directory) {
  const file = readdirSync(directory, { recursive: true }).find(
    (name) =>
      path.basename(path.dirname(name)) === "indexes" && name.endsWith(".db"),
  );
  if (!file) throw new Error("No Library index in the sandbox");
  return path.join(directory, file);
}

function seedDownloads(sandbox) {
  const db = new Database(findIndex(sandbox));
  const insert = db.prepare(
    "insert into pipeline_events (ts, kind, save_id, source, outcome, payload) values (?, 'save.ingest.completed', ?, ?, 'complete', ?)",
  );
  const sources = ["youtube", "instagram", "pinterest", "tiktok"];
  db.transaction(() => {
    for (let index = 0; index < DOWNLOADS; index++) {
      const source = sources[index % sources.length];
      const saveId = `proof-${index}`;
      insert.run(
        Date.now() - index * 60_000,
        saveId,
        source,
        JSON.stringify({
          kind: "save.ingest.completed",
          saveId,
          source,
          outcome: "complete",
          url: `https://example.com/${source}/${SUBJECTS[index % SUBJECTS.length].toLowerCase()}-${index + 1}`,
          durationMs: 1200,
          attempts: 1,
        }),
      );
    }
  })();
  db.close();
}

async function dragScrollbar(ctx, selector) {
  const bar = await ctx.eval(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); const top = r.top + (parseFloat(getComputedStyle(el).getPropertyValue("--scrollbar-inset")) || 0); return { x: Math.round(r.right - 6), top: Math.round(top), bottom: Math.round(r.bottom) }; })()`,
  );
  const from = bar.top + 16;
  const to = bar.bottom + 24;
  await ctx.mouse(bar.x, from);
  await ctx.wait(500);
  await ctx.mouse(bar.x, from, "down");
  for (let step = 1; step <= 90; step++) {
    const eased = 0.5 - Math.cos((Math.PI * step) / 90) / 2;
    await ctx.mouse(bar.x, Math.round(from + (to - from) * eased), "move", {
      modifiers: ["leftButtonDown"],
    });
  }
  await ctx.wait(400);
  await ctx.mouse(bar.x, to, "up");
  await ctx.wait(700);
  return ctx.eval(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return { top: el.scrollTop, left: el.scrollHeight - el.clientHeight - el.scrollTop }; })()`,
  );
}

exports.run = async (ctx) => {
  for (let index = ctx.seed.saves.length; index < SAVES; index++) {
    await ctx.seed.image({
      title: `${SUBJECTS[index % SUBJECTS.length]} ${index + 1}`,
      size: SIZES[index % SIZES.length],
      colors: PALETTE[index % PALETTE.length],
    });
  }
  seedDownloads(ctx.sandbox);

  await ctx.navigate("/");
  await ctx.waitFor("[data-library-card]");
  await ctx.wait(3000);
  await ctx.shot(`01-library-${ctx.theme}`);
  await ctx.record(`03-library-drag-${ctx.theme}`, async () => {
    const { left } = await dragScrollbar(ctx, LIBRARY);
    if (left > 2) throw new Error("The drag didn't reach the end");
  });
  await ctx.shot(`04-library-end-${ctx.theme}`);

  await ctx.navigate("/downloads");
  await ctx.eval(
    `[...document.querySelectorAll("button, a")].find((el) => el.textContent.trim().startsWith("Completed")).click()`,
  );
  await ctx.waitFor(`${TABLE} [role="row"]`);
  await ctx.wait(1000);
  await ctx.shot(`02-downloads-${ctx.theme}`);
  const { left } = await dragScrollbar(ctx, TABLE);
  if (left > 2) throw new Error("The drag didn't reach the end");
  await ctx.shot(`05-downloads-end-${ctx.theme}`);
};
