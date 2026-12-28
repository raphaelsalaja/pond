/** Hides Explore and Inbox from the rail's right-click menu, then opens Show Hidden from the rail's empty space. */
const RAIL = 'nav[aria-label="Sidebar Sections"]';
const CROP = { x: 0, y: 0, width: 620 };

exports.run = async (ctx) => {
  const railPoint = (label) =>
    ctx.eval(`(() => {
      const item = document.querySelector(${JSON.stringify(`${RAIL} [aria-label^="${label}"]`)});
      if (!item) return null;
      const r = item.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
  const menuItem = (label) =>
    ctx.eval(`(() => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(
        (node) => node.textContent.trim() === ${JSON.stringify(label)},
      );
      if (!item) return null;
      const r = item.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
  const rightClick = async (point) => {
    await ctx.mouse(point.x, point.y, "click", { button: "right" });
    await ctx.waitFor('[role="menu"]');
    await ctx.wait(400);
  };
  const hide = async (label) => {
    await rightClick(await ctx.waitFor(() => railPoint(label)));
    const item = await ctx.waitFor(() => menuItem(`Hide ${label}`));
    await ctx.mouse(item.x, item.y, "click");
    await ctx.waitFor(async () => !(await railPoint(label)));
    await ctx.wait(400);
  };

  await ctx.waitFor(() => railPoint("Explore"));
  await ctx.wait(800);
  await rightClick(await railPoint("Explore"));
  await ctx.shot(`01-hide-explore-${ctx.theme}`, { crop: CROP });
  const first = await menuItem("Hide Explore");
  await ctx.mouse(first.x, first.y, "click");
  await ctx.waitFor(async () => !(await railPoint("Explore")));
  await hide("Inbox");
  await ctx.shot(`02-hidden-${ctx.theme}`, { crop: CROP });

  const space = await ctx.eval(`(() => {
    const items = document.querySelectorAll(${JSON.stringify(`${RAIL} [role="group"] button`)});
    const r = items[items.length - 1].getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom + 24) };
  })()`);
  await rightClick(space);
  const hidden = await ctx.waitFor(() => menuItem("Show Hidden"));
  await ctx.mouse(hidden.x, hidden.y, "move");
  await ctx.waitFor(() => menuItem("Show All"));
  await ctx.wait(400);
  await ctx.shot(`03-show-hidden-${ctx.theme}`, {
    crop: { ...CROP, y: 170 },
  });
};
