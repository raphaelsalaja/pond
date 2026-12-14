/** Selects blocks in a Note, appends them to another Note from the grip menu, and shows both Notes after. */
const SOURCE = [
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
const TARGET = [
  "Kit for the weekend.",
  "",
  "- 35mm and the 85mm",
  "- Two spare batteries",
].join("\n");
const EDITOR = '[aria-label="Note"][contenteditable="true"]';
const MENU_ITEM = "Append to Existing Note";
const PICKER = '[role="dialog"][aria-label="Move 2 Blocks to Note"]';

async function note(ctx, title, body) {
  return ctx.eval(`(async () => {
    const created = await window.pond.query("saves.createManual", { title: ${JSON.stringify(title)}, note: ${JSON.stringify(body)}, mediaType: "text" });
    await window.pond.query("saves.writeNote", { id: created.id, markdown: ${JSON.stringify(body)} });
    return created.id;
  })()`);
}

exports.run = async (ctx) => {
  await ctx.navigate("/");
  await note(ctx, "Older notes", "Nothing to see here.");
  const targetId = await note(ctx, "Shoot plan", TARGET);
  await note(ctx, "Reading list", "Books for the trip.");
  const sourceId = await note(ctx, "Harbour series", SOURCE);
  await ctx.wait(800);
  await ctx.navigate(`/?save=${encodeURIComponent(sourceId)}`);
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
    throw new Error(`note-append: expected 2 halos, found ${count}`);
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
    ctx.eval(
      `document.querySelectorAll(${JSON.stringify(`${PICKER} [role="option"]`)}).length === 3`,
    ),
  );
  await ctx.wait(900);
  await ctx.shot(`02-picker-${ctx.theme}`);

  await ctx.eval(`(() => {
    const row = [...document.querySelectorAll(${JSON.stringify(`${PICKER} [role="option"]`)})].find((element) => element.textContent?.includes("Shoot plan"));
    row?.click();
  })()`);
  await ctx.waitFor(() =>
    ctx.eval(`(() => {
      const editor = document.querySelector(${JSON.stringify(EDITOR)});
      const toast = document.querySelector('[data-slot="toasts"]');
      return Boolean(editor && !editor.textContent.includes("Warm grain") && !editor.textContent.includes("Tide pools") && toast?.textContent.includes("Moved 2 blocks to Shoot plan"));
    })()`),
  );
  await ctx.wait(300);
  await ctx.shot(`03-moved-${ctx.theme}`, {
    crop: { selector: '[data-slot="toasts"]', padding: 220 },
  });

  const appended = await ctx.eval(`(async () => {
    const result = await window.pond.query("saves.readNote", { id: ${JSON.stringify(targetId)} });
    return result.ok ? result.markdown : "";
  })()`);
  if (
    !appended.endsWith("  - Rope coils on the pier") ||
    !appended.startsWith("Kit for the weekend.")
  ) {
    throw new Error(
      `note-append: unexpected target ${JSON.stringify(appended)}`,
    );
  }
  await ctx.navigate(`/?save=${encodeURIComponent(targetId)}`);
  await ctx.waitFor(EDITOR, 15_000);
  await ctx.wait(1200);
  await ctx.shot(`04-target-${ctx.theme}`);
};
