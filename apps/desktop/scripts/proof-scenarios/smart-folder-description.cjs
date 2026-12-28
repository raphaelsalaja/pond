/** Opens a new Smart Folder, its field list and a Description rule that matches a Save with a note, for #1540. */
const DESCRIPTION =
  "Morning light over the harbour, the first clear day in weeks.";

exports.run = async (ctx) => {
  await ctx.navigate("/");
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
    ),
  );
  await ctx.eval(
    `window.pond.tx({ kind: "update", model: "save", id: ${JSON.stringify(ctx.seed.saves[0])}, patch: { description: ${JSON.stringify(DESCRIPTION)}, notes: "Print this one" }, before: {} })`,
  );
  await ctx.eval(
    `[...document.querySelectorAll("button, [role=button], a, li, div")].find((el) => el.textContent.trim() === "New Smart Folder" && el.children.length <= 2)?.click()`,
  );
  await ctx.waitFor('[role="dialog"]', 15_000);
  await ctx.wait(600);
  await ctx.click('[aria-label="Rule 1 Field"]');
  await ctx.waitFor('[role="option"]');
  await ctx.eval(
    `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent.trim() === "Description")?.scrollIntoView({ block: "center" })`,
  );
  await ctx.wait(600);
  await ctx.shot("field-list");
  await ctx.eval(
    `[...document.querySelectorAll('[role="option"]')].find((el) => el.textContent.trim() === "Description")?.click()`,
  );
  await ctx.waitFor('[aria-label="Description Value"]');
  await ctx.click('[aria-label="Description Value"]');
  await ctx.type("harbour");
  await ctx.wait(1500);
  await ctx.shot("rule");
};
