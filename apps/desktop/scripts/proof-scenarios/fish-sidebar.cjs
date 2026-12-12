/**
 * The Fish sidebar with a full school: three pinned tiles over two-line rows,
 * each row showing its fish's latest message, then one row mid-drag.
 */
const { readdirSync } = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const PINNED = [
  { name: "Research", color: "orange", species: "goldfish" },
  { name: "Shopping", color: "blue", species: "puffer" },
  { name: "Travel", color: "green", species: "angelfish" },
];

const ROWS = [
  {
    name: "Design",
    color: "pink",
    species: "betta",
    you: "Any new references for the pricing page?",
    reply: "I found four, all saved in the last week. Two use a toggle.",
  },
  {
    name: "Reading",
    color: "violet",
    species: "manta",
    you: "Summarize what I saved about typography.",
    reply: "Most of it is about optical sizes and variable fonts.",
  },
  {
    name: "Photos",
    color: "teal",
    species: "seahorse",
    you: "Tag the film photos from Lisbon.",
  },
  { name: "Recipes", color: "red", species: "clownfish" },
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

const blank = {
  instructions: "",
  scope: { folderIds: [], tags: [] },
  model: null,
};

exports.run = async (ctx) => {
  const pinned = [];
  for (const fish of PINNED) {
    pinned.push(await ctx.query("fish.create", { ...blank, ...fish }));
  }
  const rows = [];
  for (const fish of ROWS) {
    const { you, reply, ...fields } = fish;
    rows.push({
      created: await ctx.query("fish.create", { ...blank, ...fields }),
      you,
      reply,
    });
  }

  const indexDb = findIndex(ctx.sandbox);
  if (!indexDb) throw new Error("No index database in the sandbox");
  const now = Date.now();
  const chats = [];
  for (const row of rows) {
    if (row.you) {
      chats.push({
        row,
        chat: await ctx.query("agent.newChat", { fishId: row.created.id }),
      });
    }
  }
  const sqlite = new Database(indexDb);
  const insert = sqlite.prepare(
    "INSERT INTO agent_messages (id, chat_id, role, content, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  chats.forEach(({ row, chat }, index) => {
    const at = now - (index + 1) * 3_600_000;
    insert.run(`proof-you-${index}`, chat.id, "user", row.you, null, at);
    if (row.reply) {
      insert.run(
        `proof-reply-${index}`,
        chat.id,
        "assistant",
        row.reply,
        null,
        at + 1000,
      );
    }
  });
  sqlite.close();

  /** Pins the first three, and the change it announces reloads the list with its new previews. */
  const school = await ctx.query("fish.list", {});
  const pinnedIds = new Set(pinned.map((fish) => fish.id));
  await ctx.query("fish.arrange", {
    placements: [
      ...pinned.map((fish) => ({ id: fish.id, pinned: true, section: null })),
      ...school
        .filter((fish) => !pinnedIds.has(fish.id))
        .map((fish) => ({ id: fish.id, pinned: false, section: null })),
    ],
  });

  await ctx.navigate(`/fish/${rows[0].created.id}`);
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.querySelectorAll("[data-fish-row]").length === ${ROWS.length + 1} && [...document.querySelectorAll("[data-fish-row]")].some((row) => row.textContent.includes(${JSON.stringify(ROWS[0].reply)}))`,
      ),
    15_000,
  );
  await ctx.wait(800);
  await ctx.shot("01-sidebar");

  /** Mid-drag, the row under the pointer shows only the fish and its name. */
  const start = await ctx.eval(
    `(() => { const r = document.querySelector('[data-fish-row] [aria-label=${JSON.stringify(ROWS[1].name)}]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
  );
  await ctx.mouse(start.x, start.y, "move");
  await ctx.mouse(start.x, start.y, "down");
  for (let step = 1; step <= 12; step++) {
    await ctx.mouse(start.x + step * 2, start.y + step * 6, "move", {
      modifiers: ["leftButtonDown"],
    });
  }
  await ctx.wait(400);
  await ctx.shot("02-dragging");
  await ctx.mouse(start.x + 24, start.y + 72, "up");
  console.log("fish-sidebar:", pinned.length, "pinned,", rows.length, "rows");
};
