/** A folder search with no word matches: the notice names the query above the related Saves. */
const {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
} = require("node:fs");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { load } = require("sqlite-vec");

const TEXT_MODEL =
  "onnx-community/embeddinggemma-2-ONNX@daa72c51243991dfcaf9f9137d2c573d8f7790c0:document:768:4";
const DIMENSIONS = 768;

function findIndex(directory) {
  const file = readdirSync(directory, { recursive: true }).find(
    (name) =>
      path.basename(path.dirname(name)) === "indexes" && name.endsWith(".db"),
  );
  if (!file) throw new Error("No Library index in the sandbox");
  return path.join(directory, file);
}

/** transformers.js reads the same cache layout in the sandbox; hard links keep a warm proof run quick. */
function cloneTree(source, target) {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      cloneTree(from, to);
    } else if (!existsSync(to)) {
      try {
        linkSync(from, to);
      } catch {
        copyFileSync(from, to);
      }
    }
  }
}

function localModelCache() {
  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library/Application Support/Pond/models/onnx-community",
    );
  }
  if (process.platform === "win32") {
    return path.join(
      process.env.APPDATA ?? path.join(os.homedir(), "AppData/Roaming"),
      "Pond/models/onnx-community",
    );
  }
  return path.join(
    process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"),
    "Pond/models/onnx-community",
  );
}

function warmModelCache(sandbox) {
  const source = localModelCache();
  if (!existsSync(source)) return false;
  cloneTree(source, path.join(sandbox, "app-data/models/onnx-community"));
  return true;
}

/** Vite leaves transformers' runtime dependency by name in a dev build; packaged builds carry it beside main. */
function exposeOnnxRuntime() {
  const desktop = path.resolve(__dirname, "../..");
  const requireFromDesktop = createRequire(path.join(desktop, "package.json"));
  const transformers = requireFromDesktop.resolve("@huggingface/transformers");
  const entry = createRequire(transformers).resolve("onnxruntime-node");
  const packageRoot = path.dirname(path.dirname(entry));
  const modules = path.join(desktop, "out/main/node_modules");
  mkdirSync(modules, { recursive: true });
  const link = path.join(modules, "onnxruntime-node");
  rmSync(link, { force: true });
  symlinkSync(
    packageRoot,
    link,
    process.platform === "win32" ? "junction" : "dir",
  );
}

function vector(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296 - 0.5;
  };
  const values = Array.from({ length: DIMENSIONS }, next);
  const magnitude = Math.hypot(...values);
  return values.map((value) => value / magnitude);
}

/** The renderer's sweep would need its model download before these Saves could rank, so the proof seeds their vectors. */
function seedTextVectors(sandbox, saveIds) {
  const sqlite = new Database(findIndex(sandbox));
  sqlite.pragma("busy_timeout = 30000");
  load(sqlite);
  const mark = sqlite.prepare(
    "UPDATE saves SET embedding = ?, embedding_model = ?, embedding_input = ? WHERE id = ?",
  );
  const drop = sqlite.prepare("DELETE FROM save_text_vec WHERE save_id = ?");
  const insert = sqlite.prepare(
    "INSERT INTO save_text_vec(save_id, embedding) VALUES (?, ?)",
  );
  sqlite.transaction(() => {
    saveIds.forEach((id, index) => {
      const values = vector(index + 11);
      const blob = Buffer.from(new Float32Array(values).buffer);
      mark.run(JSON.stringify(values), TEXT_MODEL, "proof-fixture", id);
      drop.run(id);
      insert.run(id, blob);
    });
  })();
  sqlite.close();
}

exports.run = async (ctx) => {
  const folder = ctx.seed.folders[0];
  const titles = [
    "Studio lighting references",
    "Editorial layout board",
    "Interface texture studies",
    "Typography direction",
    "Color script exploration",
  ];
  const extra = [];
  for (const [index, title] of titles.entries()) {
    extra.push(
      await ctx.seed.image({
        title,
        size: index % 2 ? [1100, 1400] : [1500, 1000],
        colors: [
          ["#172554", "#93c5fd"],
          ["#431407", "#fdba74"],
          ["#052e16", "#86efac"],
          ["#500724", "#f9a8d4"],
          ["#312e81", "#c4b5fd"],
        ][index],
      }),
    );
  }
  await ctx.seed.assign(extra, [folder.id]);
  seedTextVectors(ctx.sandbox, ctx.seed.saves);
  exposeOnnxRuntime();
  const warm = warmModelCache(ctx.sandbox);
  const prefs = await ctx.query("settings.getPrefs");
  await ctx.query("settings.setPrefs", {
    ai: { ...prefs.ai, semanticSearch: true },
  });
  /** Reload before the sweep reads the just-created rows: the fresh pool already has their vectors. */
  await ctx.eval("(setTimeout(() => location.reload(), 50), true)");
  await ctx.wait(1000);
  await ctx.waitFor('[data-slot="window"]', 20_000);

  await ctx.navigate(`/folders/${folder.id}`);
  await ctx.waitFor("[data-library-search]");
  await ctx.click("[data-library-search]");
  await ctx.type("jeff", { delay: 70 });
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.body.innerText.includes("No Saves Match “jeff”") && document.body.innerText.includes("Related")`,
      ),
    30_000,
  );
  await ctx.wait(900);
  await ctx.shot(`01-related-empty-${ctx.theme ?? "light"}`);
  console.log(
    "search-related-empty:",
    ctx.seed.saves.length,
    "embedded fixtures;",
    warm ? "warm model cache" : "model cache downloaded",
  );
};
