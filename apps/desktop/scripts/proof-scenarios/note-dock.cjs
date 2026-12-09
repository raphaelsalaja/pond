/** Opens a Note, docks it beside the Library from its ••• menu, then opens an image beside it, for #1091. */
const BODY = [
  "## Moodboard notes",
  "",
  "Warm grain, low sun, long shadows. Keep the palette close to the harbour shots.",
  "",
  "- [x] Pull three references from Inspiration",
  "- [ ] Check the crop on the tide series",
  "- [ ] Write the caption for the cover",
].join("\n");

const clickMenuItem = (label) =>
  `(() => { const item = [...document.querySelectorAll('[role^="menuitem"]')].find((e) => e.textContent.includes(${JSON.stringify(label)})); item?.click(); return Boolean(item); })()`;

exports.run = async (ctx) => {
  await ctx.navigate("/");
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
    ),
  );
  const noteId = await ctx.eval(`(async () => {
    const created = await window.pond.query("saves.createManual", { title: "Harbour series", note: ${JSON.stringify(BODY)}, mediaType: "text" });
    await window.pond.query("saves.writeNote", { id: created.id, markdown: ${JSON.stringify(BODY)} });
    return created.id;
  })()`);
  await ctx.wait(800);
  await ctx.navigate(`/?save=${encodeURIComponent(noteId)}`);
  await ctx.waitFor('[aria-label="Note"]', 15_000);
  await ctx.wait(800);
  await ctx.shot("01-note-open");
  await ctx.record("03-dock", async () => {
    await ctx.wait(700);
    await ctx.click('button[aria-label="Note Options"]');
    await ctx.waitFor('[role^="menuitem"]');
    await ctx.wait(900);
    await ctx.eval(clickMenuItem("Dock Beside Library"));
    await ctx.waitFor("[data-note-dock]");
    await ctx.wait(1600);
  });
  await ctx.shot("02-docked");
  const imageId = ctx.seed.saves[0];
  await ctx.navigate(`/?save=${encodeURIComponent(imageId)}`);
  await ctx.waitFor("[data-save-details] img", 15_000);
  await ctx.wait(800);
  await ctx.shot("04-docked-beside-save");
};
