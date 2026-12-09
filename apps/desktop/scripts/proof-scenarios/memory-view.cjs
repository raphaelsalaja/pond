/**
 * The memory view (#1037): memories by scope beside the Saves they cite on
 * the Explore map, a memory's evidence and actions, then Forget, which writes
 * `forgottenAt` to the file and moves the memory to Retired. Throws when the
 * file isn't written.
 */
const {
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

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

function unitFile(fields, body) {
  const lines = [
    "---",
    "version: 1",
    `id: ${fields.id}`,
    `kind: ${fields.kind}`,
    `scope: ${fields.scope ?? "global"}`,
    "recordedAt: 2026-12-08T09:00:00.000Z",
    `actor: ${fields.actor ?? "extractor:default"}`,
    `saves: [${(fields.saves ?? []).join(", ")}]`,
  ];
  if (fields.chats) lines.push(`chats: [${fields.chats.join(", ")}]`);
  if (fields.contradicts) {
    lines.push(`contradicts: [${fields.contradicts.join(", ")}]`);
  }
  if (fields.staleAt) lines.push(`staleAt: ${fields.staleAt}`);
  return `${lines.join("\n")}\n---\n\n${body}\n`;
}

const hasText = (ctx, text) =>
  ctx.eval(`document.body.innerText.includes(${JSON.stringify(text)})`);

const clickText = (ctx, text, selector = "button, [role='menuitem']") =>
  ctx.eval(
    `(() => { const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)} || e.textContent.trim().startsWith(${JSON.stringify(text)})); if (target) target.click(); return Boolean(target); })()`,
  );

exports.run = async (ctx) => {
  const info = await ctx.query("library.info", {});
  const chat = await ctx.query("agent.newChat", { fishId: "default" });
  const indexDb = findIndex(ctx.sandbox);
  if (!indexDb) throw new Error("No index database in the sandbox");
  const palettes = [
    ["#c2410c", "#fed7aa"],
    ["#0369a1", "#bae6fd"],
    ["#4d7c0f", "#d9f99d"],
    ["#be123c", "#fecdd3"],
    ["#6d28d9", "#ddd6fe"],
    ["#a16207", "#fef08a"],
    ["#0f766e", "#ccfbf1"],
    ["#334155", "#e2e8f0"],
    ["#9a3412", "#ffedd5"],
    ["#1d4ed8", "#dbeafe"],
    ["#15803d", "#dcfce7"],
  ];
  for (const [index, colors] of palettes.entries()) {
    await ctx.seed.image({
      title: `Poster ${index + 1}`,
      size: index % 3 === 0 ? [1000, 1400] : [1400, 1000],
      colors,
    });
  }
  const ids = ctx.seed.saves.slice(-14);
  const sqlite = new Database(indexDb);
  sqlite
    .prepare("UPDATE agent_chats SET title = ? WHERE id = ?")
    .run("Poster research", chat.id);
  sqlite.close();
  if (ids.length < 8) throw new Error("The sandbox has too few Saves");

  const dir = path.join(info.path, "memory");
  mkdirSync(path.join(dir, "projects"), { recursive: true });
  const write = (file, fields, body) =>
    writeFileSync(path.join(dir, file), unitFile(fields, body));
  write(
    "Context.md",
    { id: "context", kind: "context", actor: "user" },
    "# Context\n\nDesigns and builds Pond, a Mac app for keeping references.",
  );
  write(
    "posters.md",
    {
      id: "posters",
      kind: "preference",
      saves: ids.slice(0, 6),
      chats: [chat.id],
      contradicts: ["serif"],
    },
    "# Collects mid-century travel posters\n\nKeeps coming back to flat-colour travel posters with bold sans-serif type.",
  );
  write(
    "serif.md",
    { id: "serif", kind: "preference", saves: ids.slice(6, 8) },
    "# Prefers serif type on posters\n\nSaves posters set in high-contrast serifs.",
  );
  write(
    "projects/pond.md",
    {
      id: "pond-rules",
      kind: "directive",
      scope: "project:pond",
      actor: "user",
    },
    "# Pond rules\n\nEvery PR carries light and dark screenshots.",
  );
  write(
    "palette.md",
    {
      id: "palette",
      kind: "observation",
      scope: "project:pond",
      saves: ids.slice(8, 14),
    },
    "# Palette research for the icon set\n\nWarm greys and one saturated accent recur across these references.",
  );
  write(
    "launch.md",
    {
      id: "launch",
      kind: "project_status",
      scope: "project:pond",
      staleAt: "2026-12-08T10:00:00.000Z",
    },
    "# Pond 2.0 ships in November",
  );

  await ctx.navigate("/memory");
  await ctx.waitFor(
    () => hasText(ctx, "Collects mid-century travel posters"),
    15_000,
  );
  await clickText(ctx, "Collects mid-century travel posters");
  await ctx.waitFor(() => hasText(ctx, "Poster research"), 10_000);
  await ctx.wait(1500);
  await ctx.shot("01-memory");

  await ctx.click('[aria-label="Memory Actions"]');
  await ctx.waitFor(() => hasText(ctx, "Merge Into"), 10_000);
  await ctx.wait(400);
  await ctx.shot("02-actions");

  await clickText(ctx, "Forget", "[role='menuitem']");
  await ctx.waitFor(
    () =>
      ctx.eval(
        `Boolean(document.querySelector('[role="alertdialog"], [role="dialog"]'))`,
      ),
    10_000,
  );
  await ctx.wait(400);
  await ctx.eval(
    `[...document.querySelector('[role="alertdialog"], [role="dialog"]').querySelectorAll("button")].find((b) => b.textContent.trim() === "Forget").click()`,
  );
  await ctx.waitFor(() => hasText(ctx, "Forgotten."), 10_000);
  await clickText(ctx, "Retired");
  await ctx.waitFor(() => hasText(ctx, "Pond 2.0 ships in November"), 10_000);
  await ctx.wait(800);
  await ctx.shot("03-forgotten");

  const text = readFileSync(path.join(dir, "posters.md"), "utf8");
  if (!/^forgottenAt: /m.test(text) || !/^actor: user$/m.test(text)) {
    throw new Error("Forget didn't write the memory file");
  }
  console.log("memory-view: posters.md after Forget\n" + text);
};
