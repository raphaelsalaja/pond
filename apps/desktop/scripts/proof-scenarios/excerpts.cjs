/** Keeps a Note passage and a region of an image as Excerpts, and shows them in Details, for #1243. */
const BODY = [
  "## Harbour edit",
  "",
  "Warm grain, low sun, long shadows. Keep the palette close to the harbour shots, and let the tide series carry the cover.",
  "",
  "Caption the tide series after the reorder passes.",
].join("\n");
const EDITOR = '[aria-label="Note"][contenteditable="true"]';

/** The trigger of the Details row under Excerpts that reads `text`, or the first row. */
const excerptRow = (text) =>
  `[...document.querySelectorAll("li")].find((item) => item.querySelector("[aria-haspopup], button, [role=button]") && item.closest("section, div")?.textContent?.includes("Excerpts") && item.textContent?.includes(${JSON.stringify(text)}))?.querySelector("[aria-haspopup], button, [role=button]")`;

const menuItem = (label) =>
  `[...document.querySelectorAll('[role^="menuitem"]')].find((element) => element.textContent?.trim() === ${JSON.stringify(label)})`;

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
  await ctx.waitFor(EDITOR, 15_000);
  await ctx.wait(1200);

  const block = await ctx.eval(`(() => {
    const paragraph = document.querySelector(${JSON.stringify(EDITOR)}).querySelector("p").getBoundingClientRect();
    return { x: Math.round(paragraph.left + 40), y: Math.round(paragraph.top + 10) };
  })()`);
  await ctx.mouse(block.x, block.y, "move");
  await ctx.wait(700);
  await ctx.click('[aria-label="Move Block"]');
  await ctx.waitFor(() => ctx.eval(`Boolean(${menuItem("Make Excerpt")})`));
  await ctx.wait(700);
  await ctx.shot(`01-block-menu-${ctx.theme}`);

  await ctx.eval(`${menuItem("Make Excerpt")}.click()`);
  await ctx.waitFor(() => ctx.eval(`Boolean(${excerptRow("Warm grain")})`));
  /** Lets the toast leave before the shot. */
  await ctx.wait(5000);
  await ctx.eval(`${excerptRow("Warm grain")}.click()`);
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("button")].some((button) => button.textContent === "Open in Source")`,
    ),
  );
  await ctx.wait(900);
  await ctx.shot(`02-excerpt-${ctx.theme}`);
  await ctx.key("Escape");
  await ctx.wait(400);

  const imageId = ctx.seed.saves[0];
  await ctx.navigate(`/?save=${encodeURIComponent(imageId)}`);
  await ctx.waitFor('[aria-label="Crop"]', 15_000);
  await ctx.wait(1000);
  await ctx.click('[aria-label="Crop"]');
  await ctx.wait(600);
  const frame = await ctx.eval(`(() => {
    const box = document.querySelector("[data-background]").getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  })()`);
  const at = (x, y) => [
    Math.round(frame.left + frame.width * x),
    Math.round(frame.top + frame.height * y),
  ];
  const [startX, startY] = at(0.35, 0.3);
  const [endX, endY] = at(0.65, 0.62);
  await ctx.mouse(startX, startY, "move");
  await ctx.mouse(startX, startY, "down");
  for (let index = 1; index <= 12; index += 1) {
    await ctx.mouse(
      Math.round(startX + ((endX - startX) * index) / 12),
      Math.round(startY + ((endY - startY) * index) / 12),
      "move",
      { modifiers: ["leftButtonDown"] },
    );
    await ctx.wait(24);
  }
  await ctx.mouse(endX, endY, "up");
  await ctx.wait(500);
  const make = await ctx.eval(`(() => {
    const box = document.querySelector('button[aria-label="Make Excerpt"]').getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  })()`);
  await ctx.mouse(make.x, make.y, "move");
  await ctx.wait(900);
  await ctx.shot(`03-crop-${ctx.theme}`);

  await ctx.click('button[aria-label="Make Excerpt"]');
  await ctx.waitFor(() => ctx.eval(`Boolean(${excerptRow("")})`));
  await ctx.wait(5000);
  await ctx.eval(`${excerptRow("")}.click()`);
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("button")].some((button) => button.textContent === "Open in Source")`,
    ),
  );
  await ctx.wait(900);
  await ctx.shot(`04-region-${ctx.theme}`);
};
