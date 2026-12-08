/** Mod+Alt+N creates a note and opens it with the caret in its title; typing a title and a line saves both. */
const { untilSave } = require("../harness/steps.cjs");

exports.run = async (ctx) => {
  const seeded = new Set(ctx.seed.saves);
  await ctx.key("Mod+Alt+N");
  const note = await ctx.waitFor(async () => {
    const id = await ctx.eval(
      `document.querySelector('[data-library-card][data-selected="true"]')?.dataset.saveId ?? null`,
    );
    return id && !seeded.has(id) ? id : null;
  });
  await untilSave(
    ctx,
    note,
    (save) => save.mediaType === "text",
    "became a note",
  );
  await ctx.waitFor(() =>
    ctx.eval(
      `document.activeElement?.matches('[data-save-details] input[aria-label="Title"]') ?? false`,
    ),
  );
  await ctx.type("Tide tables");
  await untilSave(
    ctx,
    note,
    (save) => save.title === "Tide tables",
    "saved its title",
  );
  await ctx.click('[data-save-details] [contenteditable="true"]');
  await ctx.type("High water at noon");
  try {
    await ctx.waitFor(async () => {
      const result = await ctx.query("saves.readNote", { id: note });
      return result.ok && result.markdown.includes("High water at noon");
    });
  } catch {
    throw new Error(`Save ${note} never saved its text`);
  }
  await ctx.key("Escape");
};
