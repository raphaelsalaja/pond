/** Selects blocks in a Note, extracts them from the grip menu, and shows the new Note and what the source keeps. */
const BODY = [
  "## Harbour edit",
  "",
  "Warm grain, low sun, long shadows. Keep the palette close to the harbour shots.",
  "",
  "- Shot list",
  "  - Tide pools at dawn",
  "  - Rope coils on the pier",
  "- Cover crop",
  "",
  "Caption the tide series after the reorder passes.",
].join("\n");
const EDITOR = '[aria-label="Note"][contenteditable="true"]';
const MENU_ITEM = "Extract to New Note";

exports.run = async (ctx) => {
  await ctx.navigate("/");
  const noteId = await ctx.eval(`(async () => {
    const created = await window.pond.query("saves.createManual", { title: "Harbour series", note: ${JSON.stringify(BODY)}, mediaType: "text" });
    await window.pond.query("saves.writeNote", { id: created.id, markdown: ${JSON.stringify(BODY)} });
    return created.id;
  })()`);
  await ctx.wait(800);
  await ctx.navigate(`/?save=${encodeURIComponent(noteId)}`);
  await ctx.waitFor(EDITOR, 15_000);
  await ctx.wait(1200);

  /** A marquee down the margin selects the paragraph and the parent list item. */
  const geometry = await ctx.eval(`(() => {
    const editor = document.querySelector(${JSON.stringify(EDITOR)});
    const doc = editor.parentElement.parentElement.getBoundingClientRect();
    const paragraph = editor.querySelector("p").getBoundingClientRect();
    const item = editor.querySelector("li").getBoundingClientRect();
    return {
      startX: Math.round(doc.left + 5),
      startY: Math.round(paragraph.top + 2),
      endX: Math.round(editor.getBoundingClientRect().right - 4),
      endY: Math.round(item.top + 6),
      blockX: Math.round(paragraph.left + 40),
      blockY: Math.round(paragraph.top + 10),
    };
  })()`);

  await ctx.mouse(geometry.startX, geometry.startY, "move");
  await ctx.mouse(geometry.startX, geometry.startY, "down");
  for (let index = 1; index <= 18; index += 1) {
    await ctx.mouse(
      Math.round(
        geometry.startX + ((geometry.endX - geometry.startX) * index) / 18,
      ),
      Math.round(
        geometry.startY + ((geometry.endY - geometry.startY) * index) / 18,
      ),
      "move",
      { modifiers: ["leftButtonDown"] },
    );
    await ctx.wait(24);
  }
  await ctx.wait(700);
  await ctx.mouse(geometry.endX, geometry.endY, "up");
  await ctx.wait(900);

  const count = await ctx.eval(
    `document.querySelectorAll("[data-note-block-halo]").length`,
  );
  if (count !== 2) {
    throw new Error(`note-extract: expected 2 halos, found ${count}`);
  }

  await ctx.mouse(geometry.blockX, geometry.blockY, "move");
  await ctx.wait(700);
  await ctx.click('[aria-label="Move Block"]');
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll('[role^="menuitem"]')].some((element) => element.textContent?.includes(${JSON.stringify(MENU_ITEM)}))`,
    ),
  );
  await ctx.wait(700);
  await ctx.shot(`01-menu-${ctx.theme}`);

  await ctx.eval(`(() => {
    const item = [...document.querySelectorAll('[role^="menuitem"]')].find((element) => element.textContent?.includes(${JSON.stringify(MENU_ITEM)}));
    item?.click();
  })()`);
  await ctx.waitFor(() =>
    ctx.eval(`(() => {
      const editor = document.querySelector(${JSON.stringify(EDITOR)});
      const title = document.querySelector('input[aria-label="Title"]');
      return Boolean(editor && title && title.value === "" && editor.textContent.includes("Tide pools at dawn") && !editor.textContent.includes("Harbour edit"));
    })()`),
  );
  await ctx.wait(1200);
  await ctx.shot(`02-new-note-${ctx.theme}`);

  await ctx.navigate(`/?save=${encodeURIComponent(noteId)}`);
  await ctx.waitFor(EDITOR, 15_000);
  await ctx.wait(1200);
  const left = await ctx.eval(
    `document.querySelector(${JSON.stringify(EDITOR)}).textContent`,
  );
  if (left.includes("Tide pools") || left.includes("Warm grain")) {
    throw new Error("note-extract: the source still has the moved blocks");
  }
  await ctx.shot(`03-source-${ctx.theme}`);
};
