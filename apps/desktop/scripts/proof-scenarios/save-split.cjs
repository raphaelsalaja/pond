/**
 * Turns on Split View (#1360) and browses the Library beside the open Save:
 * Enter opens the selected card beside the grid, arrows move through the grid and
 * the viewer follows, Enter moves into the viewer, Esc hands focus back to
 * the grid and a second Esc closes the viewer. Then drags the pane's edge as
 * wide as it goes, leaving the grid a column of cards. Throws when the viewer
 * does not follow or focus lands in the wrong pane.
 */
const VIEWER = "[data-save-split] [data-save-details]";

exports.run = async (ctx) => {
  const state = () =>
    ctx.eval(`(() => {
      const viewer = document.querySelector(${JSON.stringify(VIEWER)});
      const active = document.activeElement;
      return {
        open: viewer?.getAttribute("aria-label") ?? null,
        focus: active?.closest("[data-save-split]")
          ? "viewer"
          : active?.closest("[data-save-collection]")
            ? "grid"
            : "other",
      };
    })()`);
  const expectState = async (step, check) => {
    const now = await state();
    const problem = check(now);
    if (problem) throw new Error(`${step}: ${problem} ${JSON.stringify(now)}`);
    console.log(`save-split: ${step} ok`, JSON.stringify(now));
    return now;
  };

  await ctx.navigate("/");
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
    ),
  );
  await ctx.wait(500);

  await ctx.key("Mod+Alt+S");
  await ctx.click("[data-save-id]");
  await ctx.key("Enter");
  await ctx.waitFor(VIEWER);
  await ctx.wait(1200);
  const first = await expectState("Enter opens beside the grid", (s) =>
    s.open ? (s.focus === "grid" ? null : "focus left the grid") : "no viewer",
  );
  await ctx.shot(`01-side-by-side-${ctx.theme}`);

  if (ctx.theme === "light") {
    await ctx.record("03-browse-beside", async () => {
      await ctx.wait(600);
      await ctx.key("Right");
      await ctx.wait(700);
      await ctx.key("Right");
      await ctx.wait(700);
      await ctx.key("Down");
      await ctx.wait(900);
      await expectState("arrows move the viewer with the grid", (s) =>
        s.open && s.open !== first.open && s.focus === "grid"
          ? null
          : "viewer did not follow",
      );
      await ctx.key("Enter");
      await ctx.wait(500);
      await expectState("Enter moves into the viewer", (s) =>
        s.focus === "viewer" ? null : "focus stayed out of the viewer",
      );
      await ctx.key("Right");
      await ctx.wait(900);
      await ctx.key("Escape");
      await ctx.wait(500);
      await expectState("Esc hands focus back to the grid", (s) =>
        s.open && s.focus === "grid" ? null : "focus did not return",
      );
      await ctx.key("Escape");
      await ctx.wait(800);
      await expectState("second Esc closes the viewer", (s) =>
        s.open === null ? null : "viewer still open",
      );
      await ctx.key("Enter");
      await ctx.waitFor(VIEWER);
      await ctx.wait(900);
    });
  } else {
    await ctx.key("Right");
    await ctx.wait(900);
  }

  await ctx.eval(
    `document.querySelector('[role="separator"][aria-label="Resize Viewer"]')?.focus()`,
  );
  await ctx.key("End");
  await ctx.wait(900);
  await ctx.eval(`document.querySelector("[data-save-collection]")?.focus()`);
  await ctx.wait(300);
  await ctx.shot(`02-wide-viewer-${ctx.theme}`);
};
