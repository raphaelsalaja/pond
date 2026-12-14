/**
 * Signs in to a local Pond Sync server from Settings → Sync with an emailed code, syncs the open
 * Library there, then checks the server holds only sealed objects. The server is the real one in
 * `apps/sync-service`, run with Node; it prints sign-in codes instead of emailing them.
 * The app reads the server's address when it starts, so launch it with `POND_SYNC_URL` set to
 * `http://127.0.0.1:<POND_PROOF_SYNC_PORT>`.
 */
const { spawn } = require("node:child_process");
const { mkdtempSync, readdirSync, readFileSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const SERVICE = path.resolve(__dirname, "../../../sync-service");

function startServer() {
  const data = mkdtempSync(path.join(tmpdir(), "pond-sync-proof-"));
  const port = Number(process.env.POND_PROOF_SYNC_PORT);
  if (!port || process.env.POND_SYNC_URL !== `http://127.0.0.1:${port}`) {
    throw new Error(
      "pond-sync: set POND_PROOF_SYNC_PORT and POND_SYNC_URL=http://127.0.0.1:<port> before launching",
    );
  }
  const output = [];
  const child = spawn(
    process.env.POND_PROOF_NODE || "node",
    ["--import", "tsx", "src/node.ts", data, String(port)],
    { cwd: SERVICE, env: { ...process.env, ELECTRON_RUN_AS_NODE: "" } },
  );
  child.stdout.on("data", (chunk) => output.push(chunk.toString()));
  child.stderr.on("data", (chunk) => output.push(chunk.toString()));
  process.once("exit", () => child.kill());
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    data,
    output,
    async ready() {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        if (output.join("").includes("listening")) return;
        await new Promise((resolve) => {
          setTimeout(resolve, 200);
        });
      }
      throw new Error(`pond-sync: the server didn't start\n${output.join("")}`);
    },
    code(email) {
      const pattern = new RegExp(`code for ${email}: (\\d{6})`, "g");
      const found = [...output.join("").matchAll(pattern)];
      return found.at(-1)?.[1] ?? null;
    },
  };
}

function files(folder) {
  const found = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...files(full));
    else found.push(full);
  }
  return found;
}

const button = (label) =>
  `[...document.querySelectorAll("button")].find((entry) => entry.textContent === ${JSON.stringify(label)})`;
const choice = (title) =>
  `[...document.querySelectorAll("button")].find((entry) => entry.textContent.startsWith(${JSON.stringify(title)}))`;

async function press(ctx, find) {
  await ctx.waitFor(() => ctx.eval(`Boolean(${find})`), 15_000);
  await ctx.eval(`${find}.click()`);
  await ctx.wait(400);
}

async function fill(ctx, label, text) {
  await ctx.waitFor(
    () =>
      ctx.eval(
        `[...document.querySelectorAll("label")].some((entry) => entry.textContent === ${JSON.stringify(label)})`,
      ),
    15_000,
  );
  await ctx.eval(`(() => {
    const label = [...document.querySelectorAll("label")].find((entry) => entry.textContent === ${JSON.stringify(label)});
    const input = document.getElementById(label.htmlFor);
    input.focus();
    input.select();
  })()`);
  await ctx.type(text);
}

const dialog = { selector: '[role="dialog"]', padding: 64 };
const page = { selector: "main", padding: 0 };
const EMAIL = "fish@example.com";

exports.run = async (ctx) => {
  const server = startServer();
  await server.ready();

  await ctx.navigate("/settings/sync");
  await ctx.waitFor(
    () => ctx.eval(`Boolean(${button("Set Up Sync")})`),
    20_000,
  );
  await ctx.wait(600);
  await ctx.shot("01-off", { crop: page });

  await press(ctx, button("Set Up Sync"));
  await ctx.wait(300);
  await ctx.shot("02-choose", { crop: dialog });

  await press(ctx, choice("Pond Sync"));
  await fill(ctx, "Email", EMAIL);
  await ctx.eval("document.activeElement?.blur()");
  await ctx.wait(300);
  await ctx.shot("03-email", { crop: dialog });
  await press(ctx, button("Send Code"));

  await ctx.waitFor(() => Promise.resolve(Boolean(server.code(EMAIL))), 15_000);
  await fill(ctx, "Code", server.code(EMAIL));
  await ctx.eval("document.activeElement?.blur()");
  await ctx.wait(300);
  await ctx.shot("04-code", { crop: dialog });
  await press(ctx, button("Sign In"));

  await ctx.waitFor(
    () => ctx.eval(`Boolean(${choice("This Library")})`),
    15_000,
  );
  await ctx.wait(400);
  await ctx.shot("05-library", { crop: dialog });
  await press(ctx, choice("This Library"));

  await fill(ctx, "Sync Password", "correct horse battery");
  await press(ctx, button("Turn On Sync"));
  await ctx.waitFor(
    () =>
      ctx.eval(
        `Boolean(document.querySelector('[aria-label="Recovery Code"]'))`,
      ),
    30_000,
  );
  await press(ctx, button("Done"));
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.body.textContent.includes("Synced") && !document.body.textContent.includes("Not synced yet") && document.body.textContent.includes("Free trial until")`,
      ),
    60_000,
  );
  await ctx.wait(600);
  await ctx.shot("06-synced", { crop: page });

  const stored = files(path.join(server.data, "objects"));
  const readable = stored.filter((file) =>
    readFileSync(file).includes("info.json"),
  );
  if (
    stored.length < 3 ||
    readable.length > 0 ||
    stored.some((file) => file.includes(".info"))
  ) {
    throw new Error(
      `pond-sync: expected sealed objects only, saw ${stored.length} files, ${readable.length} readable`,
    );
  }
  const bytes = stored.reduce((sum, file) => sum + statSync(file).size, 0);
  console.log(
    `pond-sync: the server holds ${stored.length} sealed objects, ${bytes} bytes`,
  );
};
