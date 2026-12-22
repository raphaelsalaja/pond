const PALETTES = [
  ["#155e75", "#a5f3fc"],
  ["#9a3412", "#fed7aa"],
  ["#14532d", "#bbf7d0"],
  ["#4c1d95", "#ddd6fe"],
  ["#1f2937", "#e5e7eb"],
  ["#a16207", "#fef08a"],
];

exports.run = async (ctx) => {
  for (let i = 0; i < 18; i++) {
    await ctx.seed.image({
      title: `Escape Study ${i + 1}`,
      colors: PALETTES[i % PALETTES.length],
    });
  }
  await ctx.navigate("/");
  await ctx.click('nav button[aria-label="Explore"]');
  await ctx.waitFor("[data-explore-ready]", 60_000);
  await ctx.wait(1500);
  await ctx.shot("explore-open");

  await ctx.record("escape-closes-explore", async () => {
    await ctx.wait(700);
    await ctx.key("Escape");
    await ctx.waitFor(async () => {
      return !(await ctx.eval(
        'Boolean(document.querySelector("[data-explore-canvas]"))',
      ));
    }, 10_000);
    await ctx.wait(700);
  });
  await ctx.shot("after-escape");

  const open = await ctx.eval(
    'Boolean(document.querySelector("[data-explore-canvas]"))',
  );
  if (open) throw new Error("Escape left Explore open");
};
