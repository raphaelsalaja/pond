/** Locks a Note with a new Lock Password, shows it and an Excerpt kept from it closed, opens it again, and checks its folder for plaintext. */
const {
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} = require("node:fs");
const path = require("node:path");

const SECRET = "Tide tables for the cove";
const BODY = [
  "## Saturday",
  "",
  `${SECRET}, and the spare key under the blue pot.`,
  "",
  "- Call the harbour office",
  "- Pay the mooring fee",
].join("\n");
const PASSWORD = "harbour lantern 1973";
const EDITOR = '[aria-label="Note"][contenteditable="true"]';
const OPTIONS = '[aria-label="Note Options"]';
const KEPT = `${SECRET}, and the spare key under the blue pot.`;

/** The trigger of the Details row under Excerpts that reads `text`. */
const excerptRow = (text) =>
  `[...document.querySelectorAll("li")].find((item) => item.querySelector("[aria-haspopup], button, [role=button]") && item.closest("section, div")?.textContent?.includes("Excerpts") && item.textContent?.includes(${JSON.stringify(text)}))?.querySelector("[aria-haspopup], button, [role=button]")`;

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

async function menuItem(ctx, label) {
  await ctx.click(OPTIONS);
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll('[role^="menuitem"]')].some((element) => element.textContent?.trim() === ${JSON.stringify(label)})`,
    ),
  );
  await ctx.wait(300);
  await ctx.eval(`(() => {
    const item = [...document.querySelectorAll('[role^="menuitem"]')].find((element) => element.textContent?.trim() === ${JSON.stringify(label)});
    item?.click();
  })()`);
}

exports.run = async (ctx) => {
  await ctx.navigate("/");
  const noteId = await ctx.eval(`(async () => {
    const created = await window.pond.query("saves.createManual", { title: "Mooring", note: null, mediaType: "text" });
    await window.pond.query("saves.writeNote", { id: created.id, markdown: ${JSON.stringify(BODY)} });
    /** A second edit keeps the first as a version, so the check below covers versions too. */
    await window.pond.query("saves.writeNote", { id: created.id, markdown: ${JSON.stringify(`${BODY}\n- Bring the chart`)} });
    /** An Excerpt kept before the lock, which stays readable as Locked. */
    const kept = await window.pond.query("excerpts.createText", { sourceId: created.id, markdown: ${JSON.stringify(KEPT)}, assets: [], hint: 0.3 });
    if (!kept.ok) throw new Error(kept.error);
    return created.id;
  })()`);
  await ctx.wait(800);
  await ctx.navigate(`/?save=${encodeURIComponent(noteId)}`);
  await ctx.waitFor(EDITOR, 15_000);
  await ctx.wait(1000);

  await menuItem(ctx, "Lock Note");
  await ctx.waitFor('input[autocomplete="new-password"]');
  await ctx.click('input[autocomplete="new-password"]');
  await ctx.type(PASSWORD, { delay: 10 });
  await ctx.key("Tab");
  await ctx.type(PASSWORD, { delay: 10 });
  await ctx.wait(500);
  await ctx.shot(`01-create-password-${ctx.theme}`);

  await ctx.eval(`(() => {
    const button = [...document.querySelectorAll('[role="dialog"] button')].find((element) => element.textContent?.trim() === "Lock Note");
    button?.click();
  })()`);
  await ctx.waitFor(
    () =>
      ctx.eval(
        `window.pond.query("saves.noteLockStatus", {}).then((status) => status.unlocked)`,
      ),
    20_000,
  );
  await ctx.wait(1500);

  await ctx.eval(`window.pond.query("saves.lockNotesNow", {})`);
  await ctx.waitFor(`[data-locked-note="${noteId}"]`, 10_000);
  await ctx.wait(1000);
  await ctx.shot(`02-locked-${ctx.theme}`);

  await ctx.waitFor(() => ctx.eval(`Boolean(${excerptRow("spare key")})`));
  await ctx.eval(`${excerptRow("spare key")}.click()`);
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll("*")].some((element) => element.childElementCount === 0 && element.textContent?.trim() === "Locked")`,
    ),
  );
  await ctx.wait(900);
  await ctx.shot(`03-locked-excerpt-${ctx.theme}`);
  await ctx.key("Escape");
  await ctx.wait(400);

  await ctx.click(`[data-locked-note="${noteId}"] input[type="password"]`);
  await ctx.type(PASSWORD, { delay: 10 });
  await ctx.eval(`(() => {
    const button = [...document.querySelectorAll('[data-locked-note] button')].find((element) => element.textContent?.trim() === "Unlock");
    button?.click();
  })()`);
  await ctx.waitFor(EDITOR, 20_000);
  await ctx.wait(1200);
  const shown = await ctx.eval(
    `document.querySelector(${JSON.stringify(EDITOR)}).textContent`,
  );
  if (!shown.includes(SECRET)) {
    throw new Error("note-lock: the unlocked Note doesn't show its text");
  }
  await ctx.shot(`04-unlocked-${ctx.theme}`);

  /** Every file the Note keeps, and whether any of them holds its words. */
  const info = await ctx.query("library.info", {});
  const folder = path.join(info.path, "items", `${noteId}.info`);
  const files = filesUnder(folder).map((file) => ({
    file: path.relative(folder, file),
    plaintext: readFileSync(file).toString("utf8").includes(SECRET),
  }));
  const save = await ctx.query("saves.get", { id: noteId });
  writeFileSync(
    path.join(ctx.out, `05-folder-${ctx.theme}.json`),
    `${JSON.stringify({ files, description: save?.description ?? null }, null, 2)}\n`,
  );
  if (files.some((entry) => entry.plaintext)) {
    throw new Error(`note-lock: plaintext on disk ${JSON.stringify(files)}`);
  }
};
