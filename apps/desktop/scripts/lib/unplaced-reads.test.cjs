const assert = require("node:assert/strict");
const test = require("node:test");
const { failOnUnplacedReads } = require("./unplaced-reads.cjs");

/** Stands in for Electron's app and for the stream its log is printed on. */
function watched() {
  const exits = [];
  const app = {
    exit: (code = 0) => exits.push(code),
    quit: () => exits.push("quit"),
  };
  const printed = [];
  const stream = { write: (chunk) => printed.push(String(chunk)) };
  failOnUnplacedReads(app, [stream]);
  return { app, stream, exits, printed };
}

const LINE =
  "21:20:06.617 > [pond library] read with no Library of its own [\n";

void test("a passing exit fails once the app has logged an unplaced read", () => {
  const { app, stream, exits, printed } = watched();
  stream.write(LINE);
  app.exit(0);
  assert.deepEqual(exits, [1]);
  assert.deepEqual(printed, [LINE]);
});

void test("a quit fails once the app has logged an unplaced read", () => {
  const { app, stream, exits } = watched();
  stream.write(Buffer.from(LINE));
  app.quit();
  assert.deepEqual(exits, [1]);
});

void test("a run with no unplaced read exits as it asked to", () => {
  const { app, stream, exits } = watched();
  stream.write("21:20:06.617 > [pond library] opened\n");
  app.exit(0);
  app.exit();
  app.quit();
  assert.deepEqual(exits, [0, 0, "quit"]);
});

void test("a failing exit keeps its own code", () => {
  const { app, stream, exits } = watched();
  stream.write(LINE);
  app.exit(3);
  assert.deepEqual(exits, [3]);
});
