/** Starts `Pond --server` over the proof Library in its own app data, then connects to it from Library > Connect to Server, browses, organizes a Save and saves a link. */
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { Menu, nativeTheme } = require("electron");

const TOKEN = "proof-server-token-0123456789abcdef0123456789";

function startServer(library, port) {
  const data = mkdtempSync(path.join(tmpdir(), "pond-proof-server-"));
  const child = spawn(
    process.execPath,
    [
      path.join(__dirname, "../.."),
      "--server",
      "--library",
      library,
      "--port",
      String(port),
    ],
    {
      env: { ...process.env, POND_SANDBOX: data, POND_SERVER_TOKEN: TOKEN },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  process.once("exit", () => {
    child.kill();
    rmSync(data, { recursive: true, force: true });
  });
  return child;
}

async function serverSaves(port) {
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/v2/saves/get?limit=50`,
      { headers: { authorization: `Bearer ${TOKEN}` } },
    );
    if (!response.ok) return 0;
    const body = await response.json();
    return body.data.filter((save) => save.thumbnail).length;
  } catch {
    return 0;
  }
}

/** The server's live Saves, read from its API and not from the window. */
async function serverSavesList(port) {
  const response = await fetch(
    `http://127.0.0.1:${port}/api/v2/saves/get?limit=50`,
    { headers: { authorization: `Bearer ${TOKEN}` } },
  );
  return (await response.json()).data;
}

async function serverViews(port) {
  const response = await fetch(
    `http://127.0.0.1:${port}/api/v2/library/views`,
    { headers: { authorization: `Bearer ${TOKEN}` } },
  );
  return (await response.json()).data;
}

async function serverFolders(port) {
  const response = await fetch(
    `http://127.0.0.1:${port}/api/v2/library/folders`,
    { headers: { authorization: `Bearer ${TOKEN}` } },
  );
  return (await response.json()).data;
}

async function serverTags(port) {
  const saves = await serverSavesList(port);
  return [...new Set(saves.flatMap((save) => save.tags))];
}

function connectItem() {
  const library = Menu.getApplicationMenu()?.items.find(
    (item) => item.label === "Library",
  );
  return library?.submenu?.items.find(
    (item) => item.label === "Connect to Server",
  );
}

exports.run = async (ctx) => {
  nativeTheme.themeSource = ctx.theme;
  const { path: library } = await ctx.query("library.info", {});
  const port = 42_000 + Math.floor(Math.random() * 2000);
  startServer(library, port);
  await ctx.waitFor(
    async () => (await serverSaves(port)) >= ctx.seed.saves.length,
    90_000,
  );

  connectItem().click();
  const win = await ctx.waitFor(() =>
    ctx
      .windows()
      .find((w) => w.webContents.getURL().includes("remote-library.html")),
  );
  win.setContentSize(1040, 720);
  const on = { window: win };
  await ctx.waitFor("form", 20_000, on);
  await ctx.wait(400);

  const fill = (label, value) =>
    ctx.eval(
      `(() => {
        const label = [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === ${JSON.stringify(label)});
        const input = document.getElementById(label.htmlFor);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`,
      on,
    );
  await fill("Address", `127.0.0.1:${port}`);
  await fill("Token", TOKEN);
  await ctx.wait(200);
  await ctx.shot("01-connect", on);

  await ctx.eval(`document.querySelector("form").requestSubmit()`, on);
  await ctx.waitFor(
    () =>
      ctx.eval(
        `[...document.querySelectorAll('ul[aria-label="Saves"] img')].filter((img) => img.complete && img.naturalWidth > 0).length >= ${ctx.seed.saves.length}`,
        on,
      ),
    30_000,
  );
  await ctx.wait(400);
  await ctx.shot("02-library", on);

  await ctx.eval(
    `document.querySelector('ul[aria-label="Saves"] button').click()`,
    on,
  );
  await ctx.waitFor('[aria-label="Save Details"] img', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("03-details", on);

  await ctx.eval(
    `(() => {
      const input = document.querySelector('input[aria-label="Add Tag"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "reference, harbour");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form.requestSubmit();
    })()`,
    on,
  );
  await ctx.waitFor('button[aria-label="Remove tag harbour"]', 10_000, on);
  await ctx.eval(
    `document.querySelector('button[aria-label="Remove tag harbour"]').click()`,
    on,
  );
  await ctx.waitFor(
    async () => (await serverTags(port)).join() === "reference",
    10_000,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(
        `!document.querySelector('button[aria-label="Remove tag harbour"]')`,
        on,
      ),
    10_000,
  );
  await ctx.wait(400);
  await ctx.shot("04-tagged", on);

  const press = (selector) =>
    ctx.eval(
      `document.querySelector(${JSON.stringify(`[aria-label="Save Details"] ${selector}`)}).click()`,
      on,
    );
  const tagged = async () =>
    (await serverSavesList(port)).find((save) =>
      save.tags.includes("reference"),
    );
  await press('[role="radio"][aria-label="4 Stars"]');
  await ctx.waitFor(async () => (await tagged()).rating === 4, 10_000);
  await press('button[aria-pressed="false"]:not([data-tone])');
  await ctx.waitFor(async () => (await tagged()).favorite, 10_000);
  const filed = (await tagged()).folderIds.length;
  await press('button[data-tone="suggested"]');
  await ctx.waitFor(
    async () => (await tagged()).folderIds.length === filed + 1,
    10_000,
  );
  /** Folders are managed from the sidebar: a subfolder, a rename, then a removal that asks first. */
  const pick = async (trigger, item) => {
    await ctx.eval(
      `document.querySelector('button[aria-label="${trigger}"]').click()`,
      on,
    );
    await ctx.waitFor('[role="menuitem"]', 10_000, on);
    await ctx.eval(
      `[...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent.trim() === "${item}").click()`,
      on,
    );
  };
  const reply = async (value, confirm) => {
    await ctx.waitFor('[role="dialog"] input', 10_000, on);
    await ctx.eval(
      `(() => {
        const input = document.querySelector('[role="dialog"] input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`,
      on,
    );
    await ctx.wait(200);
    await ctx.eval(
      `[...document.querySelectorAll('[role="dialog"] button')].find((entry) => entry.textContent.trim() === "${confirm}").click()`,
      on,
    );
  };
  const folderNamed = async (name) =>
    (await serverFolders(port)).find((folder) => folder.name === name);
  await pick("Actions for Moodboard", "New Subfolder");
  await reply("Drafts", "Create");
  await ctx.waitFor(async () => Boolean(await folderNamed("Drafts")), 10_000);
  await pick("Actions for Drafts", "Rename");
  await reply("Sketches", "Rename");
  await ctx.waitFor(
    async () =>
      (await folderNamed("Sketches"))?.parentId ===
      (await folderNamed("Moodboard"))?.id,
    10_000,
  );
  await ctx.wait(400);
  await ctx.shot("05-folders", on);
  await pick("Actions for Sketches", "Remove Folder");
  await ctx.waitFor('[role="alertdialog"]', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("06-remove-folder", on);
  await ctx.eval(
    `[...document.querySelectorAll('[role="alertdialog"] button')].find((entry) => entry.textContent.trim() === "Remove").click()`,
    on,
  );
  await ctx.waitFor(async () => !(await folderNamed("Sketches")), 10_000);

  /** Tags are managed under the folders: a group, a rename, then a removal that asks first. */
  const sidebar = (section) =>
    ctx.eval(
      `[...document.querySelectorAll('nav[aria-label="${section}"] li')].map((row) => row.textContent).join("|")`,
      on,
    );
  await ctx.eval(
    `(() => {
      const input = document.querySelector('input[aria-label="Add Tag"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "quay");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form.requestSubmit();
    })()`,
    on,
  );
  await ctx.waitFor('button[aria-label="Actions for tag quay"]', 10_000, on);
  await pick("Actions for tag quay", "Rename");
  await reply("docks", "Rename");
  await ctx.waitFor(
    async () => (await serverTags(port)).includes("docks"),
    10_000,
  );
  await ctx.eval(
    `[...document.querySelectorAll('nav[aria-label="Tag Groups"] button')].find((entry) => entry.textContent.trim() === "New Group").click()`,
    on,
  );
  await reply("Sources", "Create");
  await ctx.waitFor(
    'button[aria-label="Actions for group Sources"]',
    10_000,
    on,
  );
  /** A tag goes into a group picked from the groups that exist. */
  const menuHas = (item) => () =>
    ctx.eval(
      `[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(item)})`,
      on,
    );
  const pickOpen = (item) =>
    ctx.eval(
      `[...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent.trim() === ${JSON.stringify(item)}).click()`,
      on,
    );
  await pick("Actions for tag reference", "Add to Group");
  await ctx.waitFor(menuHas("Sources"), 10_000);
  await ctx.wait(400);
  await ctx.shot("07-add-to-group", on);
  await pickOpen("Sources");
  await ctx.waitFor(
    async () => (await sidebar("Tag Groups")) === "Sources1|reference1",
    10_000,
  );
  /** A tag no Save has yet, made from the sidebar. */
  await ctx.eval(
    `[...document.querySelectorAll('nav[aria-label="Tags"] button')].find((entry) => entry.textContent.trim() === "New Tag").click()`,
    on,
  );
  await reply("to sort", "Create");
  await ctx.waitFor('button[aria-label="Actions for tag to sort"]', 10_000, on);
  /** Converting a tag to a group asks first: it takes the tag off its Saves. */
  await pick("Actions for tag to sort", "Convert to Group");
  await ctx.waitFor('[role="alertdialog"]', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("07-convert-to-group", on);
  await ctx.eval(
    `[...document.querySelectorAll('[role="alertdialog"] button')].find((entry) => entry.textContent.trim() === "Convert").click()`,
    on,
  );
  await ctx.waitFor(
    'button[aria-label="Actions for group to sort"]',
    10_000,
    on,
  );
  /** Merging a group into another asks first, then moves its tags across. */
  await pick("Actions for tag harbour", "Add to Group");
  await ctx.waitFor(menuHas("to sort"), 10_000);
  await pickOpen("to sort");
  await ctx.waitFor(
    'button[aria-label="Actions for harbour in to sort"]',
    10_000,
    on,
  );
  await pick("Actions for group to sort", "Merge Into");
  await ctx.waitFor(menuHas("Sources"), 10_000);
  await pickOpen("Sources");
  await ctx.waitFor('[role="alertdialog"]', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("07-merge-groups", on);
  await ctx.eval(
    `[...document.querySelectorAll('[role="alertdialog"] button')].find((entry) => entry.textContent.trim() === "Merge").click()`,
    on,
  );
  await ctx.waitFor(
    async () =>
      (await sidebar("Tag Groups")) === "Sources2|reference1|harbour0",
    10_000,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(
        `!document.querySelector('[role="alertdialog"]:not([data-closed])')`,
        on,
      ),
    10_000,
  );
  await ctx.wait(400);
  await ctx.shot("07-tags", on);
  /** Merging offers the other tags only, then asks, saying it can't be undone here. */
  await pick("Actions for tag docks", "Merge Into");
  await ctx.waitFor(
    () =>
      ctx.eval(
        `[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === "reference")`,
        on,
      ),
    10_000,
  );
  await ctx.eval(
    `[...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent.trim() === "reference").click()`,
    on,
  );
  await ctx.waitFor('[role="alertdialog"]', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("07-merge-tag", on);
  await ctx.eval(
    `[...document.querySelectorAll('[role="alertdialog"] button')].find((entry) => entry.textContent.trim() === "Cancel").click()`,
    on,
  );
  await ctx.waitFor(
    () => ctx.eval(`!document.querySelector('[role="alertdialog"]')`, on),
    10_000,
  );
  await pick("Actions for tag docks", "Remove Tag");
  await ctx.waitFor('[role="alertdialog"]', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("08-remove-tag", on);
  await ctx.eval(
    `[...document.querySelectorAll('[role="alertdialog"] button')].find((entry) => entry.textContent.trim() === "Remove").click()`,
    on,
  );
  await ctx.waitFor(
    async () => (await serverTags(port)).join() === "reference",
    10_000,
  );

  /** A folder that doesn't exist yet: the server makes it, then the Save is filed in it. */
  await ctx.eval(
    `(() => {
      const input = document.querySelector('input[aria-label="New Folder"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Cover Ideas");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form.requestSubmit();
    })()`,
    on,
  );
  await ctx.waitFor(async () => {
    const made = (await serverFolders(port)).find(
      (folder) => folder.name === "Cover Ideas",
    );
    return Boolean(made) && (await tagged()).folderIds.includes(made.id);
  }, 10_000);
  await ctx.eval(
    `(() => {
      const note = document.querySelector('textarea[aria-label="Note"]');
      note.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(note, "Use for the cover");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    })()`,
    on,
  );
  await ctx.wait(200);
  /** An offscreen window holds no focus, so the field is told it lost it. */
  await ctx.eval(
    `document.querySelector('textarea[aria-label="Note"]').dispatchEvent(new FocusEvent("focusout", { bubbles: true }))`,
    on,
  );
  await ctx.waitFor(
    async () => (await tagged()).note === "Use for the cover",
    10_000,
  );
  await ctx.wait(400);
  await ctx.shot("09-organized", on);

  /** Rename the Save: the dialog starts from its name, and the server stores the new one. */
  const renameSave = () =>
    ctx.eval(
      `[...document.querySelectorAll('[aria-label="Save Details"] button')].find((b) => b.textContent.trim() === "Rename").click()`,
      on,
    );
  await renameSave();
  await ctx.waitFor('[role="dialog"] input', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("09-rename-save", on);
  await reply("Cover reference", "Rename");
  await ctx.waitFor(
    async () => (await tagged()).title === "Cover reference",
    10_000,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.querySelector('[aria-label="Save Details"] h2')?.textContent === "Cover reference" && !document.querySelector('[role="dialog"]:not([data-closed])')`,
        on,
      ),
    10_000,
  );
  await ctx.wait(400);
  await ctx.shot("09-save-renamed", on);

  const { id } = await tagged();
  await ctx.eval(
    `[...document.querySelectorAll('[aria-label="Save Details"] button')].find((b) => b.textContent === "Move to Trash").click()`,
    on,
  );
  await ctx.waitFor(
    async () => !(await serverSavesList(port)).some((save) => save.id === id),
    10_000,
  );
  await ctx.waitFor('[role="status"] button', 10_000, on);
  await ctx.wait(400);
  await ctx.shot("10-trashed", on);

  await ctx.eval(
    `document.querySelector('[role="status"] button').click()`,
    on,
  );
  await ctx.waitFor(
    async () => (await serverSavesList(port)).some((save) => save.id === id),
    10_000,
  );
  await ctx.waitFor('[aria-label="Save Details"]', 10_000, on);

  /** Another client tags the same Save; the window shows it the next time it comes forward. */
  await fetch(`http://127.0.0.1:${port}/api/v2/saves/tags`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ ids: [id], add: ["from-elsewhere"] }),
  });
  await ctx.eval(`window.dispatchEvent(new Event("focus"))`, on);
  await ctx.waitFor(
    'button[aria-label="Remove tag from-elsewhere"]',
    10_000,
    on,
  );
  await ctx.wait(400);
  await ctx.shot("11-changed-elsewhere", on);

  await ctx.eval(
    `(() => {
      const input = document.querySelector('input[aria-label="Link to Save"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "example.com");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form.requestSubmit();
    })()`,
    on,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.body.innerText.includes("The server is fetching it now")`,
        on,
      ),
    20_000,
  );
  await ctx.wait(600);
  await ctx.shot("12-saved", on);

  /** A Smart Folder made from a folder, then opened: the list shows what the server says is in it. */
  await pick("Actions for Moodboard", "New Smart Folder");
  await reply("Mood", "Create");
  await ctx.waitFor(
    async () => (await serverViews(port)).some((view) => view.name === "Mood"),
    10_000,
  );
  await ctx.waitFor(
    'nav[aria-label="Smart Folders"] button[aria-pressed]',
    10_000,
    on,
  );
  await ctx.eval(
    `document.querySelector('nav[aria-label="Smart Folders"] button[aria-pressed]').click()`,
    on,
  );
  const inMoodboard = (await folderNamed("Moodboard")).count;
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.querySelector('nav[aria-label="Smart Folders"] button[aria-pressed="true"]') !== null && document.querySelectorAll('ul[aria-label="Saves"] li').length === ${inMoodboard}`,
        on,
      ),
    10_000,
  );
  await ctx.wait(600);
  await ctx.shot("13-smart-folder", on);

  /** A Smart Folder made from rules, with the rule editor the Library window uses. */
  const OPEN_DIALOG = '[role="dialog"]:not([data-closed])';
  const fillRule = (selector, value) =>
    ctx.eval(
      `(() => {
        const input = document.querySelector(${JSON.stringify(`${OPEN_DIALOG} ${selector}`)});
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`,
      on,
    );
  const confirmRules = (label) =>
    ctx.eval(
      `[...document.querySelectorAll(${JSON.stringify(`${OPEN_DIALOG} button`)})].find((entry) => entry.textContent.trim() === "${label}").click()`,
      on,
    );
  const rulesOf = async (name) =>
    JSON.stringify(
      (await serverViews(port)).find((view) => view.name === name)?.query ??
        null,
    );
  const showsSaves = (count) =>
    ctx.waitFor(
      () =>
        ctx.eval(
          `document.querySelectorAll('ul[aria-label="Saves"] li').length === ${count} && !document.querySelector(${JSON.stringify(OPEN_DIALOG)})`,
          on,
        ),
      10_000,
    );
  await ctx.eval(
    `[...document.querySelectorAll('nav[aria-label="Smart Folders"] button')].find((entry) => entry.textContent.trim() === "New Smart Folder").click()`,
    on,
  );
  await ctx.waitFor(
    `${OPEN_DIALOG} input[aria-label="Name Value"]`,
    10_000,
    on,
  );
  await fillRule("input:not([aria-label])", "Green");
  await fillRule('input[aria-label="Name Value"]', "moss");
  await ctx.wait(500);
  await ctx.shot("13-new-smart-folder", on);
  await confirmRules("Create");
  await ctx.waitFor(
    async () => (await rulesOf("Green")).includes('"moss"'),
    10_000,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(
        `[...document.querySelectorAll('nav[aria-label="Smart Folders"] button[aria-pressed]')].some((entry) => entry.textContent.trim() === "Green")`,
        on,
      ),
    10_000,
  );
  await ctx.eval(
    `[...document.querySelectorAll('nav[aria-label="Smart Folders"] button[aria-pressed]')].find((entry) => entry.textContent.trim() === "Green").click()`,
    on,
  );
  await showsSaves(1);

  /** Edit its rules: the list follows what the server now says matches. */
  await pick("Actions for Smart Folder Green", "Edit Rules");
  await ctx.waitFor(
    `${OPEN_DIALOG} input[aria-label="Name Value"]`,
    10_000,
    on,
  );
  await fillRule('input[aria-label="Name Value"]', "o");
  await ctx.wait(500);
  await ctx.shot("13-edit-rules", on);
  await confirmRules("Save");
  await ctx.waitFor(
    async () => (await rulesOf("Green")).includes('"value":"o"'),
    10_000,
  );
  const withO = (await serverSavesList(port)).filter((save) =>
    (save.title ?? "").toLowerCase().includes("o"),
  ).length;
  await showsSaves(withO);
  await ctx.wait(600);
  await ctx.shot("13-rules-edited", on);
  /** Back to the folder's Smart Folder, where the next steps select Saves. */
  await ctx.eval(
    `[...document.querySelectorAll('nav[aria-label="Smart Folders"] button[aria-pressed]')].find((entry) => entry.textContent.trim() === "Mood").click()`,
    on,
  );
  await showsSaves(inMoodboard);

  /** Several Saves selected with Shift, then tagged in one edit. */
  const clickCard = (index, shiftKey) =>
    ctx.eval(
      `document.querySelectorAll('ul[aria-label="Saves"] button')[${index}].dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: ${shiftKey} }))`,
      on,
    );
  await clickCard(0, false);
  await clickCard(2, true);
  await ctx.waitFor('input[aria-label="Add Tag to Selected"]', 10_000, on);
  await ctx.eval(
    `(() => {
      const input = document.querySelector('input[aria-label="Add Tag to Selected"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "set");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.form.requestSubmit();
    })()`,
    on,
  );
  await ctx.waitFor(
    async () =>
      (await serverSavesList(port)).filter((save) => save.tags.includes("set"))
        .length === 3,
    10_000,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(`document.body.textContent.includes("Changed 3 Saves.")`, on),
    10_000,
  );
  await ctx.wait(600);
  await ctx.shot("14-selection", on);

  const pressNamed = (name) =>
    ctx.eval(
      `[...document.querySelectorAll("button")].find((element) => element.textContent.trim() === ${JSON.stringify(name)}).click()`,
      on,
    );
  const says = (text) => () =>
    ctx.eval(`document.body.textContent.includes(${JSON.stringify(text)})`, on);

  /** The tag comes off the three again, after the window asks. */
  await ctx.eval(
    `document.querySelector('button[aria-label="Remove tag set from selected"]').click()`,
    on,
  );
  await ctx.waitFor(says("This can't be undone from this window."), 10_000);
  await ctx.wait(600);
  await ctx.shot("15-remove-from-selection", on);
  await ctx.eval(
    `[...document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((element) => element.textContent.trim() === "Remove").click()`,
    on,
  );
  await ctx.waitFor(says('Removed "set" from 3 Saves.'), 10_000);
  await ctx.waitFor(
    async () =>
      (await serverSavesList(port)).every((save) => !save.tags.includes("set")),
    10_000,
  );

  /** Command-A selects every listed Save. */
  await ctx.eval(
    `window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", metaKey: true, bubbles: true }))`,
    on,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.querySelector('[aria-label="Selected Saves"] h2')?.textContent === document.querySelectorAll('ul[aria-label="Saves"] li').length + " Saves Selected"`,
        on,
      ),
    10_000,
  );
  await ctx.wait(600);
  await ctx.shot("16-select-all", on);
  await clickCard(0, false);
  await clickCard(2, true);
  await ctx.waitFor(says("3 Saves Selected"), 10_000);
  /** The three go to Trash, show up in the Trash list, and one comes back from there. */
  const live = (await serverSavesList(port)).length;
  await pressNamed("Move to Trash");
  await ctx.waitFor(says("Moved 3 Saves to Trash on the server."), 10_000);
  await pressNamed("Trash");
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.querySelector('nav[aria-label="Library"] button[aria-pressed="true"]')?.textContent === "Trash" && document.querySelectorAll('ul[aria-label="Saves"] li').length >= 3`,
        on,
      ),
    10_000,
  );
  await clickCard(0, false);
  await ctx.waitFor(says("In Trash on the server."), 10_000);
  await ctx.wait(600);
  await ctx.shot("17-trash", on);
  await pressNamed("Restore from Trash");
  await ctx.waitFor(says("1 Save is back in the Library."), 10_000);
  await ctx.waitFor(
    async () => (await serverSavesList(port)).length === live - 2,
    10_000,
  );

  /** A folder goes into another folder, then moves up among its new siblings. */
  const named = async (name) =>
    (await serverFolders(port)).find((folder) => folder.name === name);
  const moodboard = await named("Moodboard");
  await pick("Actions for Cover Ideas", "Move To");
  await ctx.waitFor(
    () =>
      ctx.eval(
        `[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === "Moodboard")`,
        on,
      ),
    10_000,
  );
  await ctx.wait(400);
  await ctx.shot("16-move-folder-to", on);
  await ctx.eval(
    `[...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent.trim() === "Moodboard").click()`,
    on,
  );
  await ctx.waitFor(
    async () => (await named("Cover Ideas")).parentId === moodboard.id,
    10_000,
  );
  const order = async () =>
    (await serverFolders(port))
      .filter((folder) => folder.parentId === null)
      .map((folder) => folder.name);
  const before = await order();
  await pick("Actions for Archive", "Move Up");
  await ctx.waitFor(async () => {
    const now = await order();
    return now.indexOf("Archive") === before.indexOf("Archive") - 1;
  }, 10_000);
  await ctx.wait(600);
  await ctx.shot("17-folder-moved", on);
};
