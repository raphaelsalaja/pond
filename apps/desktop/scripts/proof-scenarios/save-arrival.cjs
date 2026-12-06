/** Opens the Library, then adds Saves one at a time and as a burst, as a clip of how new Saves arrive. */
const ARRIVALS = [
  { title: "Lagoon", size: [1400, 1000], colors: ["#155e75", "#a5f3fc"] },
  { title: "Ember", size: [1000, 1300], colors: ["#9a3412", "#fed7aa"] },
  { title: "Fern", size: [1300, 1000], colors: ["#14532d", "#bbf7d0"] },
  { title: "Dusk", size: [1000, 1000], colors: ["#4c1d95", "#ddd6fe"] },
  { title: "Slate", size: [1500, 1000], colors: ["#1f2937", "#e5e7eb"] },
  { title: "Saffron", size: [1000, 1400], colors: ["#a16207", "#fef08a"] },
];

exports.run = async (ctx) => {
  await ctx.navigate("/");
  const loaded = (count) =>
    ctx.waitFor(() =>
      ctx.eval(
        `[...document.querySelectorAll("[data-library-card] img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${count}`,
      ),
    );
  await loaded(ctx.seed.saves.length);
  await ctx.wait(500);
  await ctx.shot("library");
  await ctx.record("save-arrival", async () => {
    await ctx.wait(800);
    await ctx.seed.image(ARRIVALS[0]);
    await ctx.wait(1200);
    await ctx.seed.image(ARRIVALS[1]);
    await ctx.wait(1400);
    await Promise.all(
      ARRIVALS.slice(2).map((fixture) => ctx.seed.image(fixture)),
    );
    await ctx.wait(1800);
  });
  await ctx.shot("arrived", { pair: "library" });
};
