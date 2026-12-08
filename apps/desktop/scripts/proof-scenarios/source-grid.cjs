/** Opens the Sources sidebar menu and hovers New Source, then New Watch, to show their tile grids. */
const centerOf = (label) => `(() => {
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent.trim() === ${JSON.stringify(label)},
  );
  if (!item) return null;
  const r = item.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

async function hover(ctx, label) {
  await ctx.waitFor(() => ctx.eval(`Boolean(${centerOf(label)})`));
  const point = await ctx.eval(centerOf(label));
  /** Submenus open on hover intent, which reads a short pointer path rather than one jump. */
  for (const dx of [-40, -20, 0]) {
    await ctx.mouse(point.x + dx, point.y, "move");
    await ctx.wait(120);
  }
  /** The grid that is closing still matches, so wait for this trigger's own submenu. */
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll('[role="menuitem"][data-popup-open]')].some((el) => el.textContent.trim() === ${JSON.stringify(label)}) && document.querySelectorAll('[data-layout="grid"]').length === 1`,
    ),
  );
  await ctx.wait(800);
}

exports.run = async (ctx) => {
  await ctx.navigate("/sources");
  await ctx.waitFor('[aria-label="More Source Actions"]');
  await ctx.wait(800);
  await ctx.click('[aria-label="More Source Actions"]');
  await hover(ctx, "New Source");
  await ctx.shot("01-new-source");
  await hover(ctx, "New Watch");
  await ctx.shot("02-new-watch");
};
