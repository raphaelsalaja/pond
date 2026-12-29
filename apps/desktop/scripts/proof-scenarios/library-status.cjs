/**
 * Shows the status line in Settings > Library with nothing waiting, then with a request another
 * device left in the Library whose file hasn't arrived yet.
 */
const { mkdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const row = { selector: "#setting-library-status", padding: 220 };

const line = (ctx) =>
  ctx.eval(
    `document.querySelector("#setting-library-status p")?.textContent ?? ""`,
  );

exports.run = async (ctx) => {
  const { path: library } = await ctx.query("library.info", {});
  await ctx.navigate("/settings/library");
  await ctx.waitFor(async () => (await line(ctx)).includes("waiting"), 20_000);
  await ctx.wait(600);
  await ctx.shot("01-nothing-waiting", { crop: row });

  const request = path.join(library, "requests", "0f3a9c5e7b214d68");
  mkdirSync(request, { recursive: true });
  writeFileSync(
    path.join(request, "request.json"),
    JSON.stringify({
      kind: "files",
      files: ["poster.png"],
      createdAt: new Date().toISOString(),
      deviceName: "iPhone",
    }),
  );
  await ctx.waitFor(
    async () => (await line(ctx)).includes("1 Save waiting"),
    20_000,
  );
  await ctx.wait(300);
  await ctx.shot("02-save-waiting", { crop: row });
};
