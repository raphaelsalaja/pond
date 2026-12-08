/** Two `--mcp` processes and the plain Node `mcp-server` entry must answer a tool call without opening the app's Chromium profile, whose LevelDB locks the app needs. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const electron = createRequire(import.meta.url)("electron");
const appDir = fileURLToPath(new URL("..", import.meta.url));
const sandbox = mkdtempSync(join(tmpdir(), "pond-mcp-smoke-"));

async function connect(extraArgs, env = {}) {
  const client = new Client({ name: "smoke", version: "1.0.0" });
  const childEnv = { ...process.env, POND_SANDBOX: sandbox, ...env };
  if (!env.ELECTRON_RUN_AS_NODE) delete childEnv.ELECTRON_RUN_AS_NODE;
  await client.connect(
    new StdioClientTransport({
      command: electron,
      args: extraArgs,
      env: childEnv,
    }),
  );
  return client;
}

const clients = [];
try {
  const electronClients = [
    await connect([appDir, "--mcp"]),
    await connect([appDir, "--mcp"]),
  ];
  const nodeClient = await connect([join(appDir, "out/main/mcp-server.js")], {
    ELECTRON_RUN_AS_NODE: "1",
  });
  clients.push(...electronClients, nodeClient);
  for (const client of clients) {
    const result = await client.callTool({ name: "library_overview" });
    assert.ok(!result.isError, JSON.stringify(result.content));
  }
  const duplicates = await nodeClient.callTool({
    name: "find_duplicates",
    arguments: {},
  });
  assert.ok(!duplicates.isError, JSON.stringify(duplicates.content));
  assert.deepEqual(readdirSync(join(sandbox, "chromium")), []);
  assert.equal(
    readdirSync(join(sandbox, "app-data", "mcp-sessions")).length,
    electronClients.length,
  );
  console.log("SMOKE_PASSED");
} finally {
  await Promise.all(clients.map((client) => client.close()));
  try {
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    /* Windows can keep files locked briefly after exit; leave the temp dir to the OS. */
  }
}
