/**
 * A fish proposes a memory (#1032): the reply it saved with a pending
 * `remember` change, then Approve, which writes the memory file through the
 * real review path. Throws when the file isn't written.
 */
const { readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const FISH = "default";
const ASKED =
  "Remember that Windows builds ship a day after the Mac build, once the installer is signed.";
const REPLY = "Noted. I'll keep that with Pond's release notes.";
const MEMORY =
  "Windows builds ship a day after the Mac build, once the installer is signed.";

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

exports.run = async (ctx) => {
  const info = await ctx.query("library.info", {});
  const chat = await ctx.query("agent.newChat", { fishId: FISH });
  const indexDb = findIndex(ctx.sandbox);
  if (!indexDb) throw new Error("No index database in the sandbox");
  const libraryId = path.basename(indexDb, ".db");
  const sqlite = new Database(indexDb);
  const insert = sqlite.prepare(
    "INSERT INTO agent_messages (id, chat_id, role, content, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const now = Date.now();
  insert.run("proof-ask", chat.id, "user", ASKED, null, now - 2000);
  insert.run(
    "proof-reply",
    chat.id,
    "assistant",
    REPLY,
    JSON.stringify({
      changes: [
        {
          id: "proof-memory",
          saveId: "",
          title: "Memory",
          reason: "",
          status: "pending",
          field: "action",
          action: "remember",
          before: null,
          after: `Remember: ${MEMORY.replace(/\.$/, "")}`,
          payload: {
            kind: "project_status",
            scope: "project:pond",
            libraryId,
            actor: `fish:${FISH}`,
            body: MEMORY,
          },
        },
      ],
    }),
    now - 1000,
  );
  sqlite
    .prepare("UPDATE agent_chats SET title = ? WHERE id = ?")
    .run("Windows release timing", chat.id);
  sqlite.close();

  await ctx.navigate(`/fish/${FISH}`);
  await ctx.waitFor(
    () =>
      ctx.eval(
        `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Approve")`,
      ),
    15_000,
  );
  await ctx.wait(800);
  await ctx.shot("01-proposed");

  await ctx.eval(
    `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Approve").click()`,
  );
  await ctx.waitFor(
    () =>
      ctx.eval(
        `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Undo")`,
      ),
    15_000,
  );
  await ctx.wait(800);
  await ctx.shot("02-remembered");

  const dir = path.join(info.path, "memory");
  const files = readdirSync(dir).filter((name) => name.endsWith(".md"));
  const text = files.map((name) => readFileSync(path.join(dir, name), "utf8"));
  if (
    !text.some(
      (body) => body.includes(MEMORY) && body.includes(`actor: fish:${FISH}`),
    )
  ) {
    throw new Error("Approve didn't write the memory file");
  }
  console.log("fish-memory: wrote", files.length, "memory file");
  console.log(text[0]);
};
