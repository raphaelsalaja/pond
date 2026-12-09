/**
 * Docks a Note beside the Library (#1091), then browses beside it (#1092): a
 * Folder, Quick Preview, Full View and a Canvas open next to the same editing
 * session, a Save dragged from the grid lands in the Note as a mention, and
 * Esc or opening the docked Note hands focus back to the pane. Throws when the
 * pane's editor remounts or focus goes elsewhere.
 */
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

const EDITOR = '[data-note-dock] [aria-label="Note"][contenteditable="true"]';

/** Drags a grid card onto the end of a line in the docked Note, the way the card's own dragstart fills the transfer. */
const dropCardAfter = (saveId, line) => `(async () => {
  const card = document.querySelector('[data-save-id="${saveId}"]');
  const source = card?.closest('[draggable="true"]') ?? card;
  const editor = document.querySelector(${JSON.stringify(EDITOR)});
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let text = null;
  while (walker.nextNode()) if (walker.currentNode.textContent.includes(${JSON.stringify(line)})) text = walker.currentNode;
  if (!source || !text) return false;
  const range = document.createRange();
  const end = text.textContent.indexOf(${JSON.stringify(line)}) + ${line.length};
  range.setStart(text, end);
  range.collapse(true);
  const rect = range.getClientRects()[0];
  const at = { clientX: rect.left - 1, clientY: rect.top + rect.height / 2 };
  const data = new DataTransfer();
  const fire = (el, type, point) =>
    el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data, ...point }));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const box = source.getBoundingClientRect();
  fire(source, "dragstart", { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 });
  await frame();
  fire(editor, "dragenter", at);
  fire(editor, "dragover", at);
  await frame();
  const accepted = !fire(editor, "drop", at);
  fire(source, "dragend", at);
  return accepted;
})()`;

exports.run = async (ctx) => {
  const state = () =>
    ctx.eval(`(() => {
      const editors = document.querySelectorAll('[aria-label="Note"][contenteditable="true"]');
      const editor = document.querySelector(${JSON.stringify(EDITOR)});
      return {
        same: editor?.__proof === true,
        editors: editors.length,
        focusInPane: Boolean(document.activeElement?.closest("[data-note-dock]")),
      };
    })()`);
  const expectPane = async (step, { focus } = {}) => {
    const now = await state();
    if (!now.same) throw new Error(`${step}: the docked editor remounted`);
    if (focus !== undefined && now.focusInPane !== focus) {
      throw new Error(
        `${step}: focus is ${now.focusInPane ? "" : "not "}in the pane`,
      );
    }
    console.log(`note-dock: ${step} ok`, JSON.stringify(now));
    return now;
  };

  /** Space opens Pond's own Quick Preview here, not macOS Quick Look. */
  await ctx.eval(
    `window.pond.query("settings.setPrefs", { viewer: { spaceAction: "preview" } })`,
  );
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
  await ctx.click('button[aria-label="Note Options"]');
  await ctx.waitFor('[role^="menuitem"]');
  await ctx.eval(clickMenuItem("Dock Beside Library"));
  await ctx.waitFor(EDITOR);
  await ctx.wait(1200);
  await ctx.eval(
    `document.querySelector(${JSON.stringify(EDITOR)}).__proof = true`,
  );
  await expectPane("dock", { focus: true });

  const [folder] = ctx.seed.folders;
  await ctx.navigate(`/folders/${folder.id}`);
  await ctx.waitFor(`[data-save-id="${ctx.seed.saves[0]}"]`);
  await ctx.wait(1200);
  await expectPane("folder");
  await ctx.shot("01-docked-folder");

  await ctx.record("05-drag-mention", async () => {
    await ctx.wait(700);
    const dropped = await ctx.eval(
      dropCardAfter(
        ctx.seed.saves[1],
        "Pull three references from Inspiration",
      ),
    );
    if (!dropped) throw new Error("drop: the pane refused the Save");
    await ctx.waitFor(`${EDITOR} [data-lexical-decorator]`);
    await ctx.wait(1600);
  });
  await expectPane("drop", { focus: true });
  const written = await ctx.eval(
    `window.pond.query("saves.readNote", { id: ${JSON.stringify(noteId)} }).then((r) => r.markdown)`,
  );
  if (!written.includes(`(pond://item/${ctx.seed.saves[1]})`)) {
    throw new Error(`drop: the Note's file has no mention:\n${written}`);
  }
  await ctx.shot("02-mention-dropped");

  await ctx.click(`[data-save-id="${ctx.seed.saves[0]}"]`);
  await ctx.wait(300);
  await expectPane("click a Save", { focus: false });
  await ctx.key("Escape");
  await ctx.wait(400);
  await expectPane("esc in the grid", { focus: true });

  await ctx.click(`[data-save-id="${ctx.seed.saves[2]}"]`);
  await ctx.wait(300);
  await ctx.key("Space");
  await ctx.waitFor("[data-quick-preview]", 10_000);
  await ctx.wait(1000);
  await expectPane("quick preview");
  await ctx.shot("03-quick-preview");
  await ctx.key("Space");
  await ctx.wait(600);

  await ctx.navigate(
    `/folders/${folder.id}?save=${encodeURIComponent(ctx.seed.saves[0])}`,
  );
  await ctx.waitFor("[data-save-details] img", 15_000);
  await ctx.wait(1000);
  await expectPane("full view");
  await ctx.shot("04-full-view");

  await ctx.navigate(`/?save=${encodeURIComponent(noteId)}`);
  await ctx.wait(1000);
  const opened = await expectPane("open the docked Note", { focus: true });
  if (opened.editors !== 1) {
    throw new Error("open the docked Note: the viewer mounted a second editor");
  }

  const canvas = await ctx.eval(
    `window.pond.query("canvases.create", { name: "Harbour board", saveIds: ${JSON.stringify(ctx.seed.saves.slice(0, 4))} })`,
  );
  await ctx.navigate(`/canvas/${canvas.id}`);
  await ctx.wait(2000);
  await expectPane("canvas");
  await ctx.shot("06-canvas");
};
