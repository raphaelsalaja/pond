/** Opens a Save that carries a post caption and shoots its Details pane, for #1098. */
const CAPTION = [
  "Morning light over the harbour, the first clear day in weeks.",
  "",
  "Shot on Portra 400. Styling by @studio.north, words by @ana.writes.",
  "",
  "#harbour #film #35mm #morninglight",
].join("\n");

exports.run = async (ctx) => {
  await ctx.navigate("/");
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
    ),
  );
  const saveId = ctx.seed.saves[0];
  await ctx.eval(
    `window.pond.tx({ kind: "update", model: "save", id: ${JSON.stringify(saveId)}, patch: { title: "Morning light over the harbour, the first clear day in weeks.", description: ${JSON.stringify(CAPTION)} }, before: {} })`,
  );
  await ctx.wait(500);
  await ctx.navigate(`/?save=${encodeURIComponent(saveId)}`);
  await ctx.waitFor('[aria-label="Add Folder"]', 15_000);
  await ctx.wait(800);
  await ctx.shot("details");
};
