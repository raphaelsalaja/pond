/** Records a taken shortcut in Hotkeys, swaps it, then shows a shortcut whose swap would collide again. */
const SEARCH = '[aria-label="Search Shortcuts"]';
const row = (id) => `[id="setting-shortcuts-${id}"]`;
const SWAP = `[...document.querySelectorAll("button")].find((button) => button.textContent === "Swap")`;

async function search(ctx, text) {
  await ctx.eval(`(() => {
    const field = document.querySelector(${JSON.stringify(SEARCH)});
    field.focus();
    field.select();
  })()`);
  await ctx.key("Backspace");
  await ctx.type(text);
  await ctx.wait(400);
}

async function record(ctx, id, chord) {
  await ctx.click(`${row(id)} input`);
  await ctx.wait(300);
  await ctx.key(chord);
  await ctx.wait(500);
}

exports.run = async (ctx) => {
  await ctx.navigate("/settings/shortcuts");
  await ctx.waitFor(SEARCH, 15_000);
  await ctx.wait(800);

  await search(ctx, "copy");
  await record(ctx, "save.copy-image", "Mod+Shift+C");
  await ctx.waitFor(() => ctx.eval(`Boolean(${SWAP})`));
  await ctx.shot("conflict", { crop: { selector: row("save.copy-image") } });

  await ctx.eval(`${SWAP}.click()`);
  await ctx.waitFor(() => ctx.eval(`!${SWAP}`));
  await ctx.eval(`document.activeElement?.blur()`);
  await ctx.wait(600);
  await ctx.shot("swapped", { crop: { selector: row("save.copy-url") } });

  await search(ctx, "show pond");
  await record(ctx, "app.summon", "Mod+Shift+C");
  const text = await ctx.eval(
    `document.querySelector(${JSON.stringify(row("app.summon"))}).textContent`,
  );
  if (!text.includes("Choose another shortcut.")) {
    throw new Error(
      `shortcut-swap: expected no swap for Show Pond, saw ${text}`,
    );
  }
  await ctx.shot("shared-shortcut", { crop: { selector: row("app.summon") } });
};
