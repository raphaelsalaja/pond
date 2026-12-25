const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const events = require("node:events");
const net = require("node:net");
const test = require("node:test");

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await events.once(server, "listening");
  const { port } = server.address();
  server.close();
  await events.once(server, "close");
  return port;
}

/** Prints `waiting` when another process has the turn and `held` once it has its own. */
function takeTurnIn(port) {
  const child = spawn(process.execPath, [
    "-e",
    `const { writeSync } = require("node:fs");
     require(${JSON.stringify(require.resolve("./take-turns.cjs"))})
       .takeTurn(${port}, { onWait: () => writeSync(1, "waiting\\n") });
     writeSync(1, "held\\n");
     process.stdin.on("end", () => process.exit()).resume();`,
  ]);
  let output = "";
  child.stdout.on("data", (data) => {
    output += data;
  });
  const prints = async (word) => {
    while (!output.includes(word)) await events.once(child.stdout, "data");
  };
  return { child, prints, output: () => output };
}

void test("gives the turn to the next process when one ends or is killed", async (t) => {
  const port = await freePort();
  const first = takeTurnIn(port);
  t.after(() => first.child.kill("SIGKILL"));
  await first.prints("held");

  const second = takeTurnIn(port);
  t.after(() => second.child.kill("SIGKILL"));
  await second.prints("waiting");
  assert.equal(second.output(), "waiting\n");
  first.child.kill("SIGKILL");
  await second.prints("held");

  const third = takeTurnIn(port);
  t.after(() => third.child.kill("SIGKILL"));
  await third.prints("waiting");
  second.child.stdin.end();
  await third.prints("held");
});
