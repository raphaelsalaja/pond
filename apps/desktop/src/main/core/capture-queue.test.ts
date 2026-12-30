import {
  cp,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CaptureDraft } from "@pond/schema/capture";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyAfterSave,
  CAPTURE_METADATA_WARNING,
  createCaptureQueue,
  FINISHED_CAPTURE_RETENTION_MS,
} from "./capture-queue";
import type { CaptureQueuePorts } from "./capture-queue";

function noop(): void {}

const roots: Array<string> = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
const draft = (id = "capture-1"): CaptureDraft => ({
  id,
  metadata: { tags: ["reference"], folderIds: [] },
  items: [
    { kind: "url", url: "https://example.com/one" },
    { kind: "url", url: "https://example.com/two" },
  ],
});
async function fixture(process: CaptureQueuePorts["process"]) {
  const root = await mkdtemp(join(tmpdir(), "pond-capture-test-"));
  roots.push(root);
  const ports: CaptureQueuePorts = {
    root: () => root,
    process,
    transfer: async (operation) => operation(),
  };
  return { root, ports, queue: createCaptureQueue(ports) };
}
/** A parent folder holding one Library with an interrupted and a finished job. */
async function interruptedLibrary() {
  const parent = await mkdtemp(join(tmpdir(), "pond-capture-test-"));
  roots.push(parent);
  const original = join(parent, "Old.pond");
  const before = createCaptureQueue({
    root: () => original,
    process: async (_item, _meta, id) => ({ id }),
    transfer: async (operation) => operation(),
  });
  await before.accept(draft("done"));
  await before.idle();
  const stuck = createCaptureQueue({
    root: () => original,
    process: () => new Promise(() => {}),
    transfer: async (operation) => operation(),
  });
  await stuck.accept(draft("waiting"));
  /** A busy CI runner can take over a second to start the job. */
  await expect
    .poll(async () => (await stuck.status("waiting")).state, { timeout: 5000 })
    .toBe("processing");

  const calls: Array<string> = [];
  const open = (root: string) =>
    createCaptureQueue({
      root: () => root,
      process: async (_item, _meta, id) => {
        calls.push(id);
        return { id };
      },
      transfer: async (operation) => operation(),
    });
  return { parent, original, calls, open };
}

describe("durable capture queue", () => {
  it("leaves a job for later when its Library closed before the job ran", async () => {
    const root = await mkdtemp(join(tmpdir(), "pond-capture-test-"));
    roots.push(root);
    const processed: Array<string> = [];
    const queue = createCaptureQueue({
      root: () => root,
      stillOpen: () => false,
      process: async (_item, _meta, id) => {
        processed.push(id);
        return { id };
      },
      transfer: async (operation) => operation(),
    });

    await queue.accept(draft());
    await queue.idle();

    expect(processed).toEqual([]);
    expect((await queue.status("capture-1")).state).toBe("accepted");
  });

  it("persists acceptance and resumes only the unfinished item after failure", async () => {
    const calls: Array<string> = [];
    let fail = true;
    const { root, ports, queue } = await fixture(
      async (_item, _meta, identity) => {
        calls.push(identity);
        if (identity.endsWith(":1") && fail) throw new Error("offline");
        return { id: identity };
      },
    );
    const accepted = await queue.accept(draft());
    expect(accepted.state).toBe("accepted");
    await queue.idle();
    expect((await queue.list())[0]).toMatchObject({
      state: "failed",
      completed: 1,
      error: "offline",
    });
    expect(
      JSON.parse(
        await readFile(join(root, ".capture-queue/capture-1.json"), "utf8"),
      ).library,
    ).toBe(root);
    fail = false;
    const restarted = createCaptureQueue(ports);
    await restarted.resume("capture-1");
    await restarted.idle();
    expect(calls).toEqual(["capture-1:0", "capture-1:1", "capture-1:1"]);
    expect((await restarted.list())[0]).toMatchObject({
      state: "complete",
      completed: 2,
    });
  });
  it("cancels after the active item and resumes only remaining captures", async () => {
    let release: () => void = noop;
    let began: () => void = noop;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: Array<string> = [];
    const { queue } = await fixture(async (_item, _meta, id) => {
      calls.push(id);
      began();
      await pending;
      return { id };
    });
    await queue.accept(draft());
    await started;
    await queue.cancel("capture-1");
    release();
    await queue.idle();
    expect((await queue.list())[0]).toMatchObject({
      state: "cancelled",
      completed: 1,
    });
    await queue.resume("capture-1");
    await queue.idle();
    expect(calls).toEqual(["capture-1:0", "capture-1:1"]);
    expect((await queue.list())[0]?.state).toBe("complete");
  });
  it("deduplicates a repeated accepted request and reports source duplicates", async () => {
    let calls = 0;
    const { queue } = await fixture(async () => {
      calls++;
      return { id: "existing", duplicate: true };
    });
    await queue.accept(draft());
    await queue.idle();
    await queue.accept(draft());
    await queue.idle();
    expect(calls).toBe(2);
    expect((await queue.list())[0]?.duplicateCount).toBe(2);
  });
  it("completes with a warning when a save landed but its metadata didn't", async () => {
    const { queue } = await fixture(async (_item, _meta, id) =>
      id.endsWith(":1") ? { id, warning: "Saved without folders." } : { id },
    );
    await queue.accept(draft());
    await queue.idle();
    expect((await queue.list())[0]).toMatchObject({
      state: "complete",
      saveIds: ["capture-1:0", "capture-1:1"],
      warning: "Saved without folders.",
    });
  });
  it("deletes finished jobs once their receipts have been kept long enough", async () => {
    let fail = false;
    const { root, ports, queue } = await fixture(async (_item, _meta, id) => {
      if (fail) throw new Error("offline");
      return { id };
    });
    await queue.accept(draft("done"));
    await queue.idle();
    fail = true;
    await queue.accept(draft("broken"));
    await queue.idle();
    const files = async () =>
      (await readdir(join(root, ".capture-queue"))).filter((name) =>
        name.endsWith(".json"),
      );

    await queue.recover(Date.now());
    expect((await files()).sort()).toEqual(["broken.json", "done.json"]);
    expect((await queue.status("done")).state).toBe("complete");

    const pending = createCaptureQueue({
      ...ports,
      process: () => new Promise(() => {}),
    });
    await pending.accept(draft("waiting"));

    await queue.pruneFinished(
      Date.now() + FINISHED_CAPTURE_RETENTION_MS + 1000,
    );
    expect(await files()).toEqual(["waiting.json"]);
  });
  it.each(["New.pond", "old.pond"])(
    "resumes pending jobs after their Library is renamed to %s",
    async (name) => {
      const { parent, original, calls, open } = await interruptedLibrary();
      const renamed = join(parent, name);
      await rename(original, renamed);

      const queue = open(renamed);
      await queue.recover();
      await queue.idle();

      expect(calls).toEqual(["waiting:0", "waiting:1"]);
      expect(await queue.status("waiting")).toMatchObject({
        state: "complete",
        library: renamed,
      });
      expect((await queue.status("done")).state).toBe("complete");
    },
  );
  it("resumes its own jobs past one that belongs to another Library", async () => {
    const { parent, original, calls, open } = await interruptedLibrary();
    const copy = join(parent, "Copy.pond");
    await cp(original, copy, { recursive: true });
    const stored = join(copy, ".capture-queue", "waiting.json");
    const foreign = await readFile(stored, "utf8");
    await writeFile(
      join(copy, ".capture-queue", "zz-own.json"),
      JSON.stringify({
        ...JSON.parse(foreign),
        draft: draft("zz-own"),
        library: copy,
      }),
    );

    const queue = open(copy);
    await queue.recover();
    await queue.idle();

    expect(calls).toEqual(["zz-own:0", "zz-own:1"]);
    expect((await queue.list()).map((job) => job.id)).toEqual(["zz-own"]);
    expect(await readFile(stored, "utf8")).toBe(foreign);
  });
  it("leaves pending jobs from a folder this computer doesn't have", async () => {
    const { parent, original, calls, open } = await interruptedLibrary();
    const stored = join(original, ".capture-queue", "waiting.json");
    const job = JSON.parse(await readFile(stored, "utf8"));
    await writeFile(
      stored,
      JSON.stringify({ ...job, library: join(parent, "unplugged", "A.pond") }),
    );

    const queue = open(original);
    await queue.recover();
    await queue.idle();

    expect(calls).toEqual([]);
    expect((await stat(stored)).isFile()).toBe(true);
  });
  it("deletes finished jobs that name another Library but keeps pending ones", async () => {
    const { parent, original, open } = await interruptedLibrary();
    const copy = join(parent, "Copy.pond");
    await cp(original, copy, { recursive: true });

    await open(copy).recover(Date.now() + FINISHED_CAPTURE_RETENTION_MS + 1000);

    expect(await readdir(join(copy, ".capture-queue"))).toEqual([
      "waiting.json",
    ]);
    expect((await readdir(join(original, ".capture-queue"))).sort()).toEqual([
      "done.json",
      "waiting.json",
    ]);
  });
  it("rejects invalid capture IDs", async () => {
    const { queue } = await fixture(async () => ({ id: "id" }));

    await expect(queue.cancel("../outside")).rejects.toThrow(
      "Invalid capture ID",
    );
  });

  it("stops a capture canceled right after it was accepted", async () => {
    const root = await mkdtemp(join(tmpdir(), "pond-capture-test-"));
    roots.push(root);
    const processed: Array<string> = [];
    let canceled = Promise.resolve();
    let reads = 0;
    const queue = createCaptureQueue({
      root: () => root,
      transfer: async (operation) => operation(),
      async process(_item, _metadata, id) {
        processed.push(id);
        return { id };
      },
      /** The cancel arrives while the accepted job is read back to run it. */
      async readStored(path) {
        const text = await readFile(path, "utf8");
        reads += 1;
        if (reads === 1) {
          canceled = queue.cancel("capture-1");
          await new Promise((resolve) => {
            setTimeout(resolve, 20);
          });
        }
        return text;
      },
    });
    await queue.accept(draft());
    await canceled;
    await queue.idle();
    expect((await queue.status("capture-1")).state).toBe("cancelled");
    expect(processed.length).toBeLessThan(2);
  });
});

describe("applyAfterSave", () => {
  it("keeps the save and warns when tags or folders fail", async () => {
    await expect(
      applyAfterSave({ id: "save-1", duplicate: false }, async () => {
        throw new Error("folder is gone");
      }),
    ).resolves.toEqual({
      id: "save-1",
      duplicate: false,
      warning: CAPTURE_METADATA_WARNING,
    });
  });

  it("passes the save through when its metadata lands", async () => {
    await expect(
      applyAfterSave({ id: "save-1", duplicate: true }, async () => {}),
    ).resolves.toEqual({ id: "save-1", duplicate: true });
  });
});
