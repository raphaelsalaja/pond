/** Pond must exit, and so free its single-instance lock, when Chromium's shutdown hangs or the first window's renderer dies. Run with Node after a build. */
const { execFileSync, spawn } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const EXIT_MS = 60_000;

async function runCase(name) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "pond-exit-smoke-"));
  const child = spawn(require("electron"), [__filename], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, POND_SANDBOX: sandbox, POND_EXIT_CASE: name },
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  const started = Date.now();
  const exited = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), EXIT_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  if (!exited) child.kill("SIGKILL");
  try {
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    /* Windows can keep files locked briefly after exit; leave the temp dir to the OS. */
  }
  if (!output.includes("CASE_REACHED")) {
    throw new Error(`${name}: Pond did not reach the failure`);
  }
  if (!exited) throw new Error(`${name}: Pond is still running`);
  console.log(name, `exited after ${Date.now() - started}ms`);
}

async function runAll() {
  await runCase("renderer-crash");
  /** Windows has no FIFOs to hang Chromium with; `exit-watchdog.test.ts` covers it there. */
  if (process.platform !== "win32") await runCase("stuck-shutdown");
  console.log("SMOKE_PASSED");
}

/** LevelDB opens a FIFO and waits for a writer that never comes, and Chromium waits for that task before it exits. */
async function hangShutdown({ app, BrowserWindow }) {
  const store = path.join(
    app.getPath("sessionData"),
    "Partitions/stuck/Local Storage/leveldb",
  );
  mkdirSync(store, { recursive: true });
  execFileSync("mkfifo", [path.join(store, "CURRENT")]);
  const win = new BrowserWindow({
    show: false,
    webPreferences: { partition: "persist:stuck" },
  });
  const page = path.join(process.env.POND_SANDBOX, "page.html");
  writeFileSync(page, "<title>Stuck</title>");
  await win.loadFile(page);
  void win.webContents.executeJavaScript("localStorage.length");
  await new Promise((resolve) => {
    setTimeout(resolve, 1000);
  });
  console.log("CASE_REACHED");
  app.quit();
}

function runPond() {
  const electron = require("electron");
  electron.app.once("web-contents-created", (_event, contents) => {
    if (process.env.POND_EXIT_CASE === "renderer-crash") {
      contents.once("did-navigate", () => {
        console.log("CASE_REACHED");
        contents.forcefullyCrashRenderer();
      });
    } else {
      contents.once("did-finish-load", () => void hangShutdown(electron));
    }
  });
  void import("../out/main/index.js");
}

if (process.versions.electron) runPond();
else void runAll();
