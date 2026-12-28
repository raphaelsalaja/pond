/**
 * Adds a folder from a link in Sources: the menu item, the dialog, and what it
 * says for a link iCloud has no album at. Set `POND_PROOF_FOLDER_LINK` to a real
 * iCloud Shared Album link to also add it and show its row and first imports.
 */
const item = (
  label,
) => `[...document.querySelectorAll('[role="menuitem"]')].find(
  (el) => el.textContent.trim() === ${JSON.stringify(label)},
)`;

async function openDialog(ctx) {
  await ctx.click('[aria-label="More Source Actions"]');
  await ctx.waitFor(() => ctx.eval(`Boolean(${item("New Folder From Link")})`));
  await ctx.wait(400);
}

async function submit(ctx, link) {
  await ctx.eval(`${item("New Folder From Link")}.click()`);
  await ctx.waitFor('[role="dialog"] form input');
  await ctx.wait(500);
  await ctx.type(link);
  await ctx.wait(300);
}

exports.run = async (ctx) => {
  await ctx.navigate("/sources");
  await ctx.waitFor('[aria-label="More Source Actions"]');
  await ctx.wait(800);

  await openDialog(ctx);
  await ctx.shot("01-menu");

  await submit(
    ctx,
    "https://photos.icloud.com/shared/album/0aaaaaaaaaaaaaaaaaaaaaaaa",
  );
  await ctx.shot("02-dialog");
  await ctx.eval(
    `document.querySelector('[role="dialog"] form').requestSubmit()`,
  );
  await ctx.waitFor('[role="dialog"] [role="alert"]');
  await ctx.wait(400);
  await ctx.shot("03-not-found");

  const link = process.env.POND_PROOF_FOLDER_LINK;
  if (!link) return;
  await ctx.key("Escape");
  await ctx.wait(600);
  await openDialog(ctx);
  await submit(ctx, link);
  await ctx.eval(
    `document.querySelector('[role="dialog"] form').requestSubmit()`,
  );
  await ctx.waitFor(() =>
    ctx.eval(`!document.querySelector('[role="dialog"]')`),
  );
  /** The album is read and its first files imported a few seconds after it is added. */
  await ctx.wait(15_000);
  await ctx.shot("04-album-added");
};
