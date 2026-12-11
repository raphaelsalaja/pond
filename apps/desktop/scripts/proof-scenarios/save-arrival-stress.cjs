/** Stresses Save arrivals with a Library large enough to scroll: a burst at the top, then arrivals while scrolled. */
const PALETTE = [
  ["#155e75", "#a5f3fc"],
  ["#9a3412", "#fed7aa"],
  ["#14532d", "#bbf7d0"],
  ["#4c1d95", "#ddd6fe"],
  ["#1f2937", "#e5e7eb"],
  ["#a16207", "#fef08a"],
  ["#9f1239", "#fecdd3"],
  ["#164e63", "#bae6fd"],
];
const SIZES = [
  [1400, 1000],
  [1000, 1300],
  [1300, 1000],
  [1000, 1000],
  [1500, 1000],
  [1000, 1400],
];

function fixture(title, index) {
  return {
    title,
    size: SIZES[index % SIZES.length],
    colors: PALETTE[index % PALETTE.length],
  };
}

async function seedExtra(ctx, count, prefix) {
  const start = ctx.seed.saves.length;
  for (let group = 0; group < count; group += 4) {
    await Promise.all(
      Array.from({ length: Math.min(4, count - group) }, (_, offset) =>
        ctx.seed.image(
          fixture(
            `${prefix} ${start + group + offset + 1}`,
            start + group + offset,
          ),
        ),
      ),
    );
  }
}

async function importSequentially(ctx, fixtures) {
  for (const item of fixtures) {
    await ctx.seed.image(item);
    await ctx.wait(100);
  }
}

exports.run = async (ctx) => {
  await ctx.navigate("/");
  await seedExtra(ctx, 42, "Seed");
  const loaded = (count) =>
    ctx.waitFor(
      () =>
        ctx.eval(
          `[...document.querySelectorAll("[data-library-card] img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${count}`,
        ),
      30_000,
    );
  await loaded(ctx.seed.saves.length);
  await ctx.wait(1200);
  await ctx.shot("library-top");

  await ctx.record("bulk-arrival", async () => {
    await ctx.wait(700);
    await importSequentially(
      ctx,
      Array.from({ length: 9 }, (_, index) =>
        fixture(`Bulk ${index + 1}`, index),
      ),
    );
    await ctx.wait(1800);
  });

  await loaded(ctx.seed.saves.length);
  await ctx.wait(700);
  await ctx.eval(`(() => {
    const viewport = document.querySelector("[data-library-grid-viewport]");
    viewport.scrollTop = 1300;
    return viewport.scrollTop;
  })()`);
  await ctx.wait(900);
  await ctx.shot("library-scrolled");

  await ctx.record("scrolled-arrival", async () => {
    await ctx.wait(700);
    await importSequentially(
      ctx,
      Array.from({ length: 5 }, (_, index) =>
        fixture(`Scrolled ${index + 1}`, index + 3),
      ),
    );
    await ctx.wait(1500);
  });
};
