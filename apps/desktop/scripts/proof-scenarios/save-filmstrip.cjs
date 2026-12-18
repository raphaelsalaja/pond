/**
 * Chooses View > Filmstrip (#1360) and browses below the open Save: Enter
 * opens the selected card above a strip of the grid's thumbnails, arrows in
 * the viewer move the strip's ring with it, a thumbnail opens its Save, and
 * Esc closes the viewer back to the grid. Throws when the strip and the
 * viewer disagree.
 */
const { Menu } = require("electron");

function viewItem(label) {
  const view = Menu.getApplicationMenu()?.items.find(
    (item) => item.label === "View",
  );
  const item = view?.submenu?.items.find((entry) => entry.label === label);
  if (!item) throw new Error(`No View > ${label} menu item`);
  return item;
}

/** The viewer and the strip's ring name the same Save. */
const agree = (s) =>
  s.open && s.open === s.current ? null : "strip and viewer disagree";

exports.run = async (ctx) => {
  const state = () =>
    ctx.eval(`(() => ({
      open: document.querySelector("[data-save-details]")?.getAttribute("aria-label") ?? null,
      current: document.querySelector("[data-filmstrip] [aria-current]")?.getAttribute("aria-label") ?? null,
      thumbs: document.querySelectorAll("[data-filmstrip-id]").length,
    }))()`);
  const expectState = async (step, check) => {
    const now = await state();
    const problem = check(now);
    if (problem) throw new Error(`${step}: ${problem} ${JSON.stringify(now)}`);
    console.log(`save-filmstrip: ${step} ok`, JSON.stringify(now));
    return now;
  };

  await ctx.navigate("/");
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
    ),
  );
  await ctx.wait(500);

  viewItem("Filmstrip").click();
  await ctx.click("[data-save-id]");
  await ctx.key("Enter");
  await ctx.waitFor("[data-filmstrip]");
  await ctx.wait(1500);
  const first = await expectState("Enter opens above the strip", (s) =>
    s.thumbs === ctx.seed.saves.length ? agree(s) : "strip is missing Saves",
  );
  await ctx.shot(`01-filmstrip-${ctx.theme}`);

  if (ctx.theme === "light") {
    await ctx.record("02-browse-filmstrip", async () => {
      await ctx.wait(600);
      await ctx.key("Right");
      await ctx.wait(800);
      await ctx.key("Right");
      await ctx.wait(800);
      const stepped = await expectState("arrows move the ring", (s) =>
        s.open !== first.open ? agree(s) : "viewer did not step",
      );
      await ctx.click(
        `[data-filmstrip] [data-filmstrip-id]:not([aria-current])`,
      );
      await ctx.wait(1000);
      await expectState("a thumbnail opens its Save", (s) =>
        s.open !== stepped.open ? agree(s) : "thumbnail did not open",
      );
      await ctx.key("Escape");
      await ctx.wait(900);
      await expectState("Esc closes back to the grid", (s) =>
        s.open === null && s.thumbs === 0 ? null : "viewer still open",
      );
    });
  }
};
