import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createUpdateOutcomeStore, settleStagedUpdate } from "./update-outcome";

const roots: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function storeFile() {
  const root = await mkdtemp(join(tmpdir(), "pond-update-outcome-test-"));
  roots.push(root);
  return join(root, "update-outcome.json");
}

describe("settleStagedUpdate", () => {
  const staged = { version: "2.10.0", previous: "2.9.3", restart: false };

  it("reports an install once Pond runs the downloaded version", () => {
    expect(settleStagedUpdate(staged, "2.10.0")).toEqual({
      result: "installed",
      version: "2.10.0",
      previous: "2.9.3",
    });
  });

  it("reports a failure only when a restart came back on the old version", () => {
    expect(settleStagedUpdate(staged, "2.9.3")).toBeNull();
    expect(settleStagedUpdate({ ...staged, restart: true }, "2.9.3")).toEqual({
      result: "failed",
      version: "2.10.0",
      previous: "2.9.3",
    });
  });

  it("stays quiet for a version it did not stage", () => {
    expect(settleStagedUpdate(staged, "2.11.0")).toBeNull();
    expect(settleStagedUpdate(null, "2.10.0")).toBeNull();
  });
});

describe("createUpdateOutcomeStore", () => {
  it("announces an installed update once", async () => {
    const store = createUpdateOutcomeStore(await storeFile());
    await store.recordDownloaded("2.10.0", "2.9.3");

    await expect(store.take("2.10.0")).resolves.toEqual({
      result: "installed",
      version: "2.10.0",
      previous: "2.9.3",
    });
    await expect(store.take("2.10.0")).resolves.toBeNull();
  });

  it("marks a restart so an install that did not happen is reported", async () => {
    const store = createUpdateOutcomeStore(await storeFile());
    await store.recordDownloaded("2.10.0", "2.9.3");
    await store.recordRestart();

    await expect(store.take("2.9.3")).resolves.toEqual({
      result: "failed",
      version: "2.10.0",
      previous: "2.9.3",
    });
  });

  it("ignores a missing or unreadable record", async () => {
    const file = await storeFile();
    const store = createUpdateOutcomeStore(file);
    await store.recordRestart();
    await expect(store.take("2.10.0")).resolves.toBeNull();

    await writeFile(file, "not json", "utf8");
    await expect(store.take("2.10.0")).resolves.toBeNull();
  });
});
