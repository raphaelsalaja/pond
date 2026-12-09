/**
 * Set Up Memory (#1033): the menu entry, the chat it opens, a drafted reply
 * that proposes the three memory files and lists a contradiction, then
 * Approve, which writes them. Throws when a file isn't written.
 */
const { readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const FISH = "default";
const ANSWER =
  "I design and build Pond, a Mac app for keeping references. Keep replies short and plain, and never delete anything without asking.";
const REPLY = [
  "Here's a first draft of your memory. Approve it to write the files, or deny it and tell me what to change. You can edit them any time in your Library's memory folder.",
  "**Contradictions**",
  "- Reply length: your ChatGPT export says you like detailed, step-by-step answers, but you just asked for short, plain replies. Which should agents follow? I've left it out of Voice.md until you say.",
].join("\n\n");
const FILES = [
  {
    path: "Context.md",
    kind: "context",
    body: "# Context\n\nDesigns and builds Pond, a local-first Mac app for keeping references. Most Saves are posters, type specimens and interface screenshots.",
  },
  {
    path: "Voice.md",
    kind: "context",
    body: "# Voice\n\nPlain British English. Short sentences, no exclamation marks, no filler.",
  },
  {
    path: "Rules-for-Agents.md",
    kind: "directive",
    body: "# Rules for agents\n\n- Ask before deleting or moving anything.\n- Cite the Saves an answer draws on.",
  },
];

function findIndex(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const found =
        entry.name === "indexes"
          ? readdirSync(full)
              .filter((name) => name.endsWith(".db"))
              .map((name) => path.join(full, name))[0]
          : findIndex(full);
      if (found) return found;
    }
  }
  return null;
}

const hasButton = (ctx, label) =>
  ctx.eval(
    `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === ${JSON.stringify(label)})`,
  );

exports.run = async (ctx) => {
  const info = await ctx.query("library.info", {});
  await ctx.navigate(`/fish/${FISH}`);
  await ctx.click('[aria-label="Fish Actions"]');
  await ctx.waitFor(
    () =>
      ctx.eval(
        `(() => { const item = [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent === "Set Up Memory"); if (item) item.dataset.proof = "set-up-memory"; return Boolean(item); })()`,
      ),
    10_000,
  );
  await ctx.wait(400);
  await ctx.shot("01-menu");

  await ctx.click('[data-proof="set-up-memory"]');
  await ctx.waitFor(
    () =>
      ctx.eval(`document.body.innerText.includes("Let's set up your memory")`),
    15_000,
  );
  await ctx.wait(800);
  await ctx.shot("02-opening");

  const chats = await ctx.query("agent.chats", { fishId: FISH });
  const chat = chats.find((entry) => entry.title === "Set Up Memory");
  if (!chat) throw new Error("Set Up Memory didn't create a chat");
  const opening = await ctx.query("agent.messages", { chatId: chat.id });
  if (!opening[0]?.metadata?.memorySetup) {
    throw new Error("The opening message isn't flagged as memory setup");
  }

  const indexDb = findIndex(ctx.sandbox);
  if (!indexDb) throw new Error("No index database in the sandbox");
  const libraryId = path.basename(indexDb, ".db");
  const sqlite = new Database(indexDb);
  const insert = sqlite.prepare(
    "INSERT INTO agent_messages (id, chat_id, role, content, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const now = Date.now();
  insert.run("proof-answer", chat.id, "user", ANSWER, null, now - 2000);
  insert.run(
    "proof-draft",
    chat.id,
    "assistant",
    REPLY,
    JSON.stringify({
      changes: FILES.map((file, index) => ({
        id: `proof-file-${index}`,
        saveId: "",
        title: "Memory",
        reason: "",
        status: "pending",
        field: "action",
        action: "remember",
        before: null,
        after: `Write ${file.path}: ${file.body
          .replace(/^#[^\n]*\n/, "")
          .replaceAll(/\s+/g, " ")
          .trim()
          .replace(/\.$/, "")}`,
        payload: {
          kind: file.kind,
          path: file.path,
          libraryId,
          actor: `fish:${FISH}`,
          body: file.body,
        },
      })),
    }),
    now - 1000,
  );
  sqlite
    .prepare("UPDATE agent_chats SET updated_at = ? WHERE id = ?")
    .run(now, chat.id);
  sqlite.close();

  /** The open chat keeps its loaded messages, so reload to read the drafted reply. */
  await ctx.eval("location.reload()").catch(() => undefined);
  await ctx.wait(2000);
  await ctx.waitFor(() => hasButton(ctx, "Approve").catch(() => false), 30_000);
  await ctx.wait(800);
  await ctx.shot("03-drafted");

  await ctx.eval(
    `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Approve").click()`,
  );
  await ctx.waitFor(() => hasButton(ctx, "Undo"), 15_000);
  await ctx.wait(800);
  await ctx.shot("04-approved");

  const dir = path.join(info.path, "memory");
  for (const file of FILES) {
    const text = readFileSync(path.join(dir, file.path), "utf8");
    if (!text.includes(file.body) || !text.includes(`actor: fish:${FISH}`)) {
      throw new Error(`Approve didn't write ${file.path}`);
    }
  }
  console.log("memory-setup: wrote", FILES.map((file) => file.path).join(", "));
  console.log(readFileSync(path.join(dir, "Context.md"), "utf8"));
};
