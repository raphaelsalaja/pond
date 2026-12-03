import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { endMcpProcesses } from "./mcp-processes";

const POND = `/Applications/Pond Test ${process.pid}.app/Contents/MacOS/Pond`;
const STUCK_POND = `${POND}-stuck`;
const IDLE = 'setInterval(() => {}, 1000); console.log("ready");';

async function start(argv0: string, args: Array<string>, script = IDLE) {
  const child = spawn(process.execPath, ["-e", script, "--", ...args], {
    argv0,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(child.stdout, "data");
  return child;
}

describe.skipIf(process.platform === "win32")("endMcpProcesses", () => {
  let servers: Array<ChildProcess> = [];
  let others: Array<ChildProcess> = [];
  let stuck: Array<ChildProcess> = [];

  beforeAll(async () => {
    [servers, others, stuck] = await Promise.all([
      Promise.all([start(POND, ["--mcp"]), start(POND, ["--mcp"])]),
      Promise.all([start(POND, []), start(`${POND}-other`, ["--mcp"])]),
      Promise.all([
        start(
          STUCK_POND,
          ["--mcp"],
          `process.on("SIGTERM", () => {}); ${IDLE}`,
        ),
      ]),
    ]);
  });

  afterAll(() => {
    for (const child of [...servers, ...others, ...stuck]) {
      child.kill("SIGKILL");
    }
  });

  it("ends every MCP process of this app and leaves other processes running", async () => {
    expect(await endMcpProcesses(POND)).toBe(2);

    expect(servers.map((child) => child.signalCode)).toEqual([
      "SIGTERM",
      "SIGTERM",
    ]);
    expect(others.map((child) => child.signalCode)).toEqual([null, null]);
  });

  it("kills an MCP process that ignores the request to quit", async () => {
    await endMcpProcesses(STUCK_POND, 100);

    expect(stuck.map((child) => child.signalCode)).toEqual(["SIGKILL"]);
  });

  it("does nothing when no MCP client is connected", async () => {
    expect(await endMcpProcesses(`${POND}-unused`)).toBe(0);
  });
});
