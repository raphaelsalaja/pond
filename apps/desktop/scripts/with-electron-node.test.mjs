import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { electronNodeInvocation, exitCodeOf } from "./with-electron-node.mjs";

void test("runs the script as Node inside Electron", () => {
  const invocation = electronNodeInvocation(
    "electron.exe",
    ["./node_modules/drizzle-kit/bin.cjs", "generate"],
    { PATH: "p" },
  );
  assert.deepEqual(invocation, {
    command: "electron.exe",
    args: ["./node_modules/drizzle-kit/bin.cjs", "generate"],
    env: { PATH: "p", ELECTRON_RUN_AS_NODE: "1" },
  });
});

void test("passes a cancelled run on to the child", async () => {
  const source = new EventEmitter();
  const child = new EventEmitter();
  const sent = [];
  child.kill = (signal) => sent.push(signal);

  const exitCode = exitCodeOf(child, source);
  source.emit("SIGTERM", "SIGTERM");
  child.emit("exit", null, "SIGTERM");

  assert.equal(await exitCode, 1);
  assert.deepEqual(sent, ["SIGTERM"]);
  assert.equal(source.listenerCount("SIGTERM"), 0);
});
