/**
 * Entities and contradictions in the memory view (#1036): memories grouped
 * under the person or project they're about, then the Contradictions list,
 * where Confirm keeps one memory and marks the other stale. Throws when the
 * files aren't written.
 */
const {
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} = require("node:fs");
const path = require("node:path");

function unitFile(fields, body) {
  const lines = [
    "---",
    "version: 1",
    `id: ${fields.id}`,
    `kind: ${fields.kind}`,
    `scope: ${fields.scope ?? "global"}`,
    `recordedAt: ${fields.recordedAt ?? "2026-12-08T09:00:00.000Z"}`,
    `actor: ${fields.actor ?? "extractor:default"}`,
    `saves: [${(fields.saves ?? []).join(", ")}]`,
  ];
  if (fields.contradicts) {
    lines.push(`contradicts: [${fields.contradicts.join(", ")}]`);
  }
  if (fields.entities) lines.push(`entities: [${fields.entities.join(", ")}]`);
  if (fields.entityType) lines.push(`entityType: ${fields.entityType}`);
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
  const palettes = [
    ["#c2410c", "#fed7aa"],
    ["#0369a1", "#bae6fd"],
    ["#4d7c0f", "#d9f99d"],
    ["#be123c", "#fecdd3"],
    ["#6d28d9", "#ddd6fe"],
    ["#a16207", "#fef08a"],
  ];
  for (const [index, colors] of palettes.entries()) {
    await ctx.seed.image({
      title: `Poster ${index + 1}`,
      size: index % 2 === 0 ? [1000, 1400] : [1400, 1000],
      colors,
    });
  }
  const ids = ctx.seed.saves.slice(-6);

  const dir = path.join(info.path, "memory");
  mkdirSync(path.join(dir, "entities"), { recursive: true });
  const write = (file, fields, body) =>
    writeFileSync(path.join(dir, file), unitFile(fields, body));
  write(
    "Context.md",
    { id: "context", kind: "context", actor: "user" },
    "# Context\n\nDesigns and builds Pond, a Mac app for keeping references.",
  );
  write(
    "entities/ada-vale.md",
    { id: "ada", kind: "entity", entityType: "person" },
    "# Ada Vale",
  );
  write(
    "entities/pond.md",
    { id: "pond", kind: "entity", entityType: "project" },
    "# Pond",
  );
  write(
    "ada-posters.md",
    {
      id: "ada-posters",
      kind: "world",
      saves: ids.slice(0, 3),
      entities: ["ada"],
    },
    "Ada Vale prints her travel posters on a risograph.",
  );
  write(
    "ada-laser.md",
    {
      id: "ada-laser",
      kind: "world",
      saves: ids.slice(3, 4),
      entities: ["ada"],
      recordedAt: "2026-11-02T09:00:00.000Z",
    },
    "Ada Vale prints her posters on a laser printer.",
  );
  write(
    "ada-switch.md",
    {
      id: "ada-switch",
      kind: "world",
      saves: ids.slice(4, 6),
      entities: ["ada"],
      contradicts: ["ada-laser"],
    },
    "Ada Vale switched from laser printing to a risograph this autumn.",
  );
  write(
    "pond-icons.md",
    { id: "pond-icons", kind: "observation", entities: ["pond"] },
    "Pond's icon set uses warm greys with one saturated accent.",
  );

  await ctx.navigate("/memory");
  await ctx.waitFor(
    () => hasText(ctx, "Ada Vale prints her travel posters"),
    15_000,
  );
  await clickText(ctx, "Ada Vale prints her travel posters");
  await ctx.waitFor(() => hasText(ctx, "Related Memories"), 10_000);
  await ctx.wait(1500);
  await ctx.shot(`01-entities-${ctx.theme}`);

  await clickText(ctx, "Contradictions");
  await ctx.waitFor(
    () => hasText(ctx, "Confirm keeps one and marks the other stale."),
    10_000,
  );
  await ctx.eval(
    `[...document.querySelectorAll('[aria-label="Close Details"]')].forEach((b) => b.click()); true`,
  );
  await ctx.wait(1200);
  await ctx.shot(`02-contradictions-${ctx.theme}`);

  await clickText(ctx, "Confirm");
  await ctx.waitFor(() => hasText(ctx, "No Contradictions"), 10_000);
  await ctx.wait(800);
  await ctx.shot(`03-settled-${ctx.theme}`);

  const switched = readFileSync(path.join(dir, "ada-switch.md"), "utf8");
  const laser = readFileSync(path.join(dir, "ada-laser.md"), "utf8");
  if (!/^confirmedAt: /m.test(switched) || !/^staleAt: /m.test(laser)) {
    throw new Error("Confirm didn't write both memory files");
  }
  if (!readdirSync(dir).includes("entities")) {
    throw new Error("The entities folder is gone");
  }
  console.log("memory-entities: confirmed one side, marked the other stale");
};
