/** Two `--mcp` processes must answer a tool call without opening the app's Chromium profile, whose LevelDB locks the app needs. */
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

async function connect() {
  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: electron,
      args: [appDir, "--mcp"],
      env: { ...process.env, POND_SANDBOX: sandbox },
    }),
  );
  return client;
}

const clients = [];
try {
  clients.push(await connect(), await connect());
  for (const client of clients) {
    const result = await client.callTool({ name: "library_overview" });
    assert.ok(!result.isError, JSON.stringify(result.content));
  }
  assert.deepEqual(readdirSync(join(sandbox, "chromium")), []);
  assert.equal(
    readdirSync(join(sandbox, "app-data", "mcp-sessions")).length,
    clients.length,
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
