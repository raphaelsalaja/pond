import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { JsonValue } from "@pond/schema/json";
import { nativeRequestSchema, nativeResponseSchema } from "@pond/schema/native";
import type { NativeResponse } from "@pond/schema/native";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queuedSavesPath } from "./paths";

/**
 * Runs the real `pond-native-host` with no Pond listening, the way a browser starts it
 * while Pond is closed. The Windows build is compiled by the Package workflow.
 */
const SOURCE = resolve(
  import.meta.dirname,
  "../../../native-host/pond-native-host.c",
);
const COMPILER = process.env.CC ?? "cc";
const hasCompiler =
  process.platform !== "win32" &&
  spawnSync(COMPILER, ["--version"]).status === 0;

const draft = {
  id: "0d9f4c1e-3f5e-4a53-9a55-0f0a6f6d9a11",
  trigger: "action",
  metadata: { title: 'A "quoted" title', tags: ["type"], folderIds: [] },
  items: [{ kind: "url", url: "https://example.com/a?type=capture.queue" }],
};

/** Chrome writes keys in alphabetical order, so `type` follows the draft. */
const QUEUED: JsonValue = { draft, type: "capture.queue" };

const NOT_QUEUED: ReadonlyArray<JsonValue> = [
  { type: "hello" },
  { type: "capture.accept", draft },
  /** The text sits in a nested value, not in the request's own type. */
  { type: "capture.accept", draft: { ...draft, trigger: "capture.queue" } },
  { draft: { type: "capture.queue" }, type: "capture.status" },
];

interface HostRun {
  reply: NativeResponse;
  folder: string;
  files: Array<string>;
}

function frame(value: JsonValue): Buffer {
  const body = Buffer.from(JSON.stringify(value));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(body.length);
  return Buffer.concat([length, body]);
}

function send(host: string, home: string, value: JsonValue): HostRun {
  const env = { HOME: home, XDG_CONFIG_HOME: join(home, ".config") };
  const run = spawnSync(host, [], { input: frame(value), env });
  const reply = nativeResponseSchema.parse(
    JSON.parse(run.stdout.subarray(4).toString("utf8")),
  );
  const folder = queuedSavesPath(process.platform, undefined, env, home);
  try {
    return { reply, folder, files: readdirSync(folder) };
  } catch {
    /** The host makes the folder only when it keeps a save. */
    return { reply, folder, files: [] };
  }
}

describe.skipIf(!hasCompiler)("pond-native-host with Pond closed", () => {
  let work: string;
  let queued: HostRun;
  let refused: Array<HostRun>;

  beforeAll(() => {
    work = mkdtempSync(join(tmpdir(), "pond-host-"));
    const host = join(work, "pond-native-host");
    const built = spawnSync(COMPILER, ["-O2", "-o", host, SOURCE]);
    if (built.status !== 0) throw new Error(built.stderr.toString("utf8"));
    queued = send(host, mkdtempSync(join(work, "home-")), QUEUED);
    const home = mkdtempSync(join(work, "home-"));
    refused = NOT_QUEUED.map((request) => send(host, home, request));
  }, 60_000);

  afterAll(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it("keeps a queued save where Pond looks for it and says so", () => {
    expect(queued.reply).toEqual({ ok: true, data: { queued: true } });
    expect(queued.files).toHaveLength(1);
    const [name = ""] = queued.files;
    expect(name).toMatch(/^\d{13}-\d+\.json$/);
    const kept = nativeRequestSchema.parse(
      JSON.parse(readFileSync(join(queued.folder, name), "utf8")),
    );
    expect(kept).toMatchObject({
      type: "capture.queue",
      draft: { id: draft.id, items: draft.items },
    });
  });

  it("answers offline to everything else, and says it can queue", () => {
    expect(refused.map((run) => run.reply)).toEqual(
      NOT_QUEUED.map(() => ({ ok: false, error: "offline", queue: true })),
    );
    expect(refused.flatMap((run) => run.files)).toEqual([]);
  });
});
