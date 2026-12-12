/**
 * Measures what a quick `explore.layout` costs when re-placement is needed: Saves arrived since the map last settled,
 * or ringed Saves' vectors completed. For each trial the quick answer's latency and flags are recorded, then the
 * non-quick correction that catches up with the placement run. Run by `bench-place.mjs` in the sandbox
 * `benchmark-library.cjs` built; Libraries are built without the embedding models, so vectors are seeded synthetically.
 */
const { app } = require("electron");
const { writeFileSync } = require("node:fs");
const {
  driver,
  evalIn,
  keepOffscreen,
  keepPainting,
  openLibrary,
} = require("./harness/driver.cjs");
const { seedVectors } = require("./harness/vectors.cjs");

const sandbox = process.env.POND_SANDBOX;
const output = process.env.POND_BENCH_OUTPUT;
const WINDOW_SIZE = { width: 1440, height: 900 };
if (!sandbox || !output) {
  console.error("bench-place: run through bench-place.mjs.");
  process.exit(1);
}

keepPainting();
app.on("browser-window-created", (_, win) => keepOffscreen(win));

let step = "launch";
const onStep = (name) => {
  step = name;
};
const deadline = setTimeout(() => fail(new Error("timed out")), 300_000);
function fail(error) {
  clearTimeout(deadline);
  console.error(`BENCHMARK_FAILED place at ${step}`);
  console.error(error?.stack ?? error);
  app.exit(1);
}

/** Times the quick answer and the settled correction after it, reporting what the quick answer says about itself. */
const TIMED = `(async () => {
  const t0 = performance.now();
  const answer = await window.pond.query("explore.layout", { quick: true });
  const quick = Math.round((performance.now() - t0) * 10) / 10;
  const t1 = performance.now();
  await window.pond.query("explore.layout", {});
  const settled = Math.round((performance.now() - t1) * 10) / 10;
  return {
    quick,
    settled,
    arranging: answer.arranging,
    placing: answer.placing ?? null,
    cards: answer.ids.length,
    waiting: answer.waiting,
  };
})()`;

async function main() {
  const win = await openLibrary(sandbox, { size: WINDOW_SIZE, onStep });
  const ctx = driver(win, { sandbox, onStep });

  onStep("first layout");
  /** The map a Library has before indexing finishes: no vectors, everyone in the ring. */
  const first = await evalIn(
    win,
    `(async () => {
      const layout = await window.pond.query("explore.layout", {});
      return { version: layout.version };
    })()`,
  );
  seedVectors(app.getPath("userData"), first.version, () => true);
  /** Lay the scope out for real, so every trial starts from a settled stored map. */
  await evalIn(
    win,
    `(async () => {
      await window.pond.query("explore.layout", { quick: true });
      await window.pond.query("explore.layout", {});
      return true;
    })()`,
    120_000,
  );

  const trials = [];
  for (let trial = 0; trial < 5; trial++) {
    onStep(`trial ${trial + 1}`);
    /** Three brand-new Saves, vectors and all: the next read has placement work to do. */
    for (let i = 0; i < 3; i++) {
      await ctx.seed.image({ title: `arrival-${trial}-${i}` });
    }
    seedVectors(app.getPath("userData"), first.version, () => true);
    trials.push(await evalIn(win, TIMED, 120_000));
  }

  clearTimeout(deadline);
  writeFileSync(output, JSON.stringify({ trials }, null, 2));
  console.log(`BENCHMARK_MEASURED ${JSON.stringify({ trials })}`);
  app.exit(0);
}

import("../out/main/index.js").catch(fail);
main().catch(fail);
