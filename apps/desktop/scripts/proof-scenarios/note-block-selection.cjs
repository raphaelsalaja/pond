/** Selects several blocks in a Note with the margin marquee, then opens the selection-aware grip menu. */
const BODY = [
  "## Harbour edit",
  "",
  "Warm grain, low sun, long shadows. Keep the palette close to the harbour shots.",
  "",
  "Pull three references before choosing the cover crop.",
  "",
  "> Keep the sequence quiet and let the last frame breathe.",
  "",
  "Caption the tide series after the reorder passes.",
].join("\n");
const EDITOR = '[aria-label="Note"][contenteditable="true"]';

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

  const geometry = await ctx.eval(`(() => {
    const editor = document.querySelector(${JSON.stringify(EDITOR)});
    const documentElement = editor?.parentElement?.parentElement;
    const blocks = [...(editor?.children ?? [])].slice(0, 4);
    if (!editor || !documentElement || blocks.length < 4) return null;
    const doc = documentElement.getBoundingClientRect();
    const first = blocks[0].getBoundingClientRect();
    const third = blocks[2].getBoundingClientRect();
    const content = editor.getBoundingClientRect();
    return {
      startX: Math.round(doc.left + 5),
      startY: Math.round(first.top + 2),
      endX: Math.round(content.right - 4),
      endY: Math.round(third.bottom - 2),
      firstBlockX: Math.round(first.left + Math.min(40, first.width / 2)),
      firstBlockY: Math.round(first.top + Math.min(10, first.height / 2)),
    };
  })()`);
  if (!geometry) throw new Error("block-selection: missing note geometry");

  const drag = async (proofPace = false) => {
    const steps = 18;
    const stepPause = proofPace ? 120 : 24;
    await ctx.mouse(geometry.startX, geometry.startY, "move");
    await ctx.mouse(geometry.startX, geometry.startY, "down");
    for (let index = 1; index <= steps; index += 1) {
      await ctx.mouse(
        Math.round(
          geometry.startX + ((geometry.endX - geometry.startX) * index) / steps,
        ),
        Math.round(
          geometry.startY + ((geometry.endY - geometry.startY) * index) / steps,
        ),
        "move",
        { modifiers: ["leftButtonDown"] },
      );
      await ctx.wait(stepPause);
    }
    await ctx.wait(proofPace ? 1000 : 700);
    await ctx.mouse(geometry.endX, geometry.endY, "up");
    await ctx.wait(proofPace ? 1200 : 900);
  };

  if (ctx.theme === "light") {
    await ctx.record("03-marquee", () => drag(true), {
      crop: { selector: EDITOR, padding: 96 },
    });
  } else {
    await drag();
  }

  const count = await ctx.eval(
    `document.querySelectorAll("[data-note-block-halo]").length`,
  );
  if (count !== 3) {
    throw new Error(`block-selection: expected 3 halos, found ${count}`);
  }
  await ctx.shot(`01-selected-${ctx.theme}`);

  await ctx.mouse(geometry.firstBlockX, geometry.firstBlockY, "move");
  await ctx.wait(700);
  await ctx.click('[aria-label="Move Block"]');
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll('[role^="menuitem"], [role="group"] legend, .group-label, body')].some((element) => element.textContent?.includes("3 blocks"))`,
    ),
  );
  await ctx.wait(700);
  await ctx.shot(`02-selection-menu-${ctx.theme}`);
};
