/** Lets one process on this computer run at a time. The turn is a local port, so a crash gives it up too. */
const events = require("node:events");
const net = require("node:net");
const { isMainThread, Worker, workerData } = require("node:worker_threads");

const HOST = "127.0.0.1";
const HELD = 1;
const FAILED = 2;

async function hold(port) {
  const waiting = new Set();
  const server = net.createServer((socket) => {
    waiting.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => waiting.delete(socket));
  });
  server.listen({ port, host: HOST, exclusive: true });
  try {
    await events.once(server, "listening");
    return true;
  } catch (error) {
    if (error.code === "EADDRINUSE") return false;
    throw error;
  }
}

/** Connects to the process that holds the turn and resolves when it exits. */
function released(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: HOST });
    socket.on("error", () => {});
    socket.once("close", resolve);
  });
}

async function holdNext({ port, state }) {
  let result = HELD;
  try {
    while (!(await hold(port))) await released(port);
  } catch {
    result = FAILED;
  }
  Atomics.store(state, 0, result);
  Atomics.notify(state, 0);
}

/**
 * Blocks until no other process holds `port`, then holds it until this process exits.
 * Blocking keeps Electron from becoming ready before the app registers its schemes.
 */
function takeTurn(port, { onWait = () => {} } = {}) {
  const state = new Int32Array(new SharedArrayBuffer(4));
  new Worker(__filename, { workerData: { port, state } }).unref();
  if (Atomics.wait(state, 0, 0, 2000) === "timed-out") {
    onWait();
    Atomics.wait(state, 0, 0);
  }
  if (Atomics.load(state, 0) === FAILED) {
    throw new Error(`Port ${port} on ${HOST} can't be opened`);
  }
}

if (!isMainThread && workerData?.state) void holdNext(workerData);

module.exports = { takeTurn };
