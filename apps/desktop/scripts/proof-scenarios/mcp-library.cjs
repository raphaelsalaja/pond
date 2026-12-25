const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const path = require("node:path");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StdioClientTransport,
} = require("@modelcontextprotocol/sdk/client/stdio.js");

const EDIT = '[aria-label="Edit Library"]';

async function editLibrary(ctx, enabled) {
  const id = await ctx.eval("window.pond.libraryId()");
  await ctx.click(EDIT);
  await ctx.waitFor(
    async () =>
      (await ctx.query("settings.getPrefs", {})).agent.mcpAccess.libraries[id]
        ?.edit === enabled,
  );
}

exports.run = async (ctx) => {
  assert(process.env.POND_SANDBOX?.includes("pond-proof-"));
  const client = new Client({ name: "proof", version: "1.0.0" });
  const site = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(
      "<title>Type specimens</title><p>A collection of typefaces.</p>",
    );
  });
  await new Promise((resolve, reject) => {
    site.once("error", reject);
    site.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${site.address().port}/type`;
  const call = (name, args) => client.callTool({ name, arguments: args });
  const save = {
    operation: "saves.addLinks",
    arguments: { intent: "capture", urls: [url] },
  };
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.join(__dirname, "../../out/main/mcp-server.js")],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      }),
    );
    const created = await ctx.query("rules.create", {
      rule: {
        name: "Tag new captures",
        enabled: true,
        trigger: { kind: "newSave", channels: ["captures"], ownerId: null },
        conditions: { combinator: "and", rules: [] },
        actions: [{ kind: "addTags", tags: ["Typography"] }],
      },
    });
    assert(created.ok);
    const discovery = await call("list_operations", {
      operation: save.operation,
    });
    assert.equal(discovery.structuredContent.editLibrary, false);
    assert.equal((await call("run_operation", save)).isError, true);
    await ctx.navigate("/settings/mcp");
    await ctx.waitFor(EDIT);
    await ctx.eval(
      `document.querySelector('${EDIT}').scrollIntoView({block:"center"})`,
    );
    await ctx.wait(800);
    await ctx.shot(`01-off-${ctx.theme}`);
    await editLibrary(ctx, true);
    await ctx.wait(500);
    await ctx.shot(`02-on-${ctx.theme}`);

    const preview = await call("run_operation", { ...save, dryRun: true });
    assert.equal(preview.structuredContent.submittedLinkCount, 1);
    await editLibrary(ctx, false);
    const revoked = await call("run_operation", {
      ...save,
      effectsDigest: preview.structuredContent.effectsDigest,
    });
    assert.equal(revoked.isError, true);
    await editLibrary(ctx, true);
    await ctx.key("Escape");
    await ctx.waitFor(() => ctx.eval(`!document.querySelector('${EDIT}')`));
    const capture = async () => {
      await ctx.wait(800);
      const added = await call("run_operation", save);
      const [receipt] = added.structuredContent.result.results;
      assert.equal(receipt.outcome, "created");
      await ctx.waitFor(async () => {
        const row = await ctx.query("saves.get", { id: receipt.id });
        return row.status === "complete" && row.tags.includes("Typography");
      }, 60_000);
      const read = await call("read_save", { id: receipt.id });
      const { save: saved } = JSON.parse(read.content[0].text);
      assert.equal(saved.inbox, "review");
      assert.equal(saved.status, "complete");
      assert(saved.tags.includes("Typography"));
      const card = `[data-save-id="${receipt.id}"]`;
      await ctx.waitFor(card);
      await ctx.click(card);
      await ctx.waitFor(() =>
        ctx.eval('document.body.innerText.includes("Typography")'),
      );
      await ctx.wait(1000);
    };
    if (ctx.theme === "light") await ctx.record("04-save-link", capture);
    else await capture();
    await ctx.shot(`03-captured-${ctx.theme}`);
  } finally {
    await client.close();
    site.close();
  }
};
