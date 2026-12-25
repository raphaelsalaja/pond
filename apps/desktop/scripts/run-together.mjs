#!/usr/bin/env node
/**
 * Runs sibling scripts at the same time: `run-together.mjs build-haptics build-note-lock`.
 * Each script's output prints in one piece when it ends, and every script finishes before a failure exits.
 */

import { spawn } from "node:child_process";
import { resolve } from "node:path";

function run(name) {
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [resolve(import.meta.dirname, `${name}.mjs`)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const output = [];
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => output.push(chunk));
    child.once("error", (error) => output.push(Buffer.from(`${error}\n`)));
    child.once("close", (code) => {
      process.stdout.write(Buffer.concat(output));
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(
        `[pond] ${name} ${code === 0 ? "finished" : "failed"} in ${seconds}s`,
      );
      done({ name, code });
    });
  });
}

const results = await Promise.all(process.argv.slice(2).map(run));
const failed = results.filter(({ code }) => code !== 0);
if (failed.length > 0) {
  console.error(`[pond] failed: ${failed.map(({ name }) => name).join(", ")}`);
  process.exit(1);
}
