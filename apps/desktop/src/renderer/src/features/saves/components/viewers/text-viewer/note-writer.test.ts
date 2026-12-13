import type { QueryResult } from "@shared/query-contracts";
import type { SavesIdInput } from "@shared/saves-contracts-shared";
import type { NoteWriteInput } from "@shared/saves-mutation-contracts";
import { describe, expect, it } from "vitest";
import { NoteWriter } from "./note-writer";
import type { NoteWriterQuery } from "./note-writer";

type WriteInput = SavesIdInput & NoteWriteInput;
type WriteResult = QueryResult<"saves.writeNote">;

function writtenBase(input: WriteInput | undefined) {
  return input && "markdown" in input ? input.base : undefined;
}

function setup(
  markdown = "mine",
  write?: (input: WriteInput) => Promise<WriteResult>,
) {
  let live = markdown;
  const shown = { markdown, frontmatter: "" };
  const replacements: Array<{ markdown: string; frontmatter?: string }> = [];
  const replaced = Promise.withResolvers<void>();
  const writes: Array<WriteInput> = [];
  const reads: Array<SavesIdInput> = [];
  const readRequested = Promise.withResolvers<void>();
  const writeResults: Array<WriteResult> = [];
  const query: NoteWriterQuery = {
    writeNote: async (input) => {
      writes.push(input);
      if (write) return write(input);
      return (
        writeResults.shift() ?? { ok: true, revision: `rev-${writes.length}` }
      );
    },
    readNote: async (input) => {
      reads.push(input);
      readRequested.resolve();
      return {
        ok: true,
        markdown: "from disk",
        frontmatter: "",
        path: "note.md",
        revision: "sha-read",
      };
    },
  };
  const writer = new NoteWriter({
    id: "note",
    base: { revision: "rev-0", markdown },
    query,
    shown: () => shown,
    onReplace: (next) => {
      replacements.push(next);
      replaced.resolve();
    },
  });
  const liveNow = () => live;
  writer.mount(liveNow, live);
  return {
    writer,
    live: liveNow,
    writes,
    reads,
    writeResults,
    replacements,
    replaced: replaced.promise,
    readRequested: readRequested.promise,
    setLive(next: string) {
      live = next;
    },
    shown,
  };
}

describe("NoteWriter", () => {
  it("serializes writes and sends the base returned by the previous write", async () => {
    const first = Promise.withResolvers<WriteResult>();
    const firstSent = Promise.withResolvers<void>();
    const session = setup("mine", async () => {
      if (session.writes.length === 1) {
        firstSent.resolve();
        return first.promise;
      }
      return { ok: true, revision: "rev-2" };
    });

    const one = session.writer.write("one", session.live);
    const two = session.writer.write("two", session.live);
    await firstSent.promise;
    expect(writtenBase(session.writes[0])).toEqual({
      revision: "rev-0",
      markdown: "mine",
    });
    first.resolve({ ok: true, revision: "rev-1" });

    await Promise.all([one, two]);
    expect(writtenBase(session.writes[1])).toEqual({
      revision: "rev-1",
      markdown: "one",
    });
  });

  it("replaces the editor with merged text when nothing newer was typed", async () => {
    const session = setup();
    session.writeResults.push({
      ok: true,
      revision: "rev-merged",
      merged: "mine\n\nappended",
    });

    await expect(session.writer.write("mine", session.live)).resolves.toBe(
      true,
    );

    expect(session.replacements).toEqual([{ markdown: "mine\n\nappended" }]);
    session.writeResults.push({ ok: true, revision: "rev-next" });
    await session.writer.write("next", session.live);
    expect(writtenBase(session.writes[1])).toEqual({
      revision: "rev-merged",
      markdown: "mine\n\nappended",
    });
  });

  it("keeps newer typing out of a merged replace and leaves the next write stale", async () => {
    const pending = Promise.withResolvers<WriteResult>();
    const session = setup("mine", async () =>
      session.writes.length === 1
        ? pending.promise
        : { ok: true, revision: "rev-next" },
    );
    const writing = session.writer.write("mine", session.live);
    session.setLive("mine newer");
    pending.resolve({
      ok: true,
      revision: "rev-merged",
      merged: "mine\n\nappended",
    });

    await expect(writing).resolves.toBe(true);
    expect(session.replacements).toEqual([]);
    await session.writer.write("mine newer", session.live);
    expect(writtenBase(session.writes[1])).toEqual({
      revision: "rev-0",
      markdown: "mine",
    });
  });

  it("drops a stale editor's flush after the session replaces its text", async () => {
    const session = setup();
    const stale = session.live;
    session.writer.replaced("replacement");

    await expect(session.writer.write("old", stale)).resolves.toBe(true);

    expect(session.writes).toEqual([]);
  });

  it("reads and replaces when a new file hash arrives while the editor is idle", async () => {
    const session = setup();

    session.writer.check("sha-disk");
    await session.replaced;

    expect(session.replacements).toEqual([
      { markdown: "from disk", frontmatter: "" },
    ]);
    expect(session.reads).toEqual([{ id: "note" }]);
  });

  it("does not read for a new file hash while the editor is dirty", () => {
    const session = setup();
    session.setLive("dirty");

    session.writer.check("sha-disk");

    expect(session.reads).toEqual([]);
  });

  it("does not read while a write is in flight, then picks up the hash when it settles", async () => {
    const pending = Promise.withResolvers<WriteResult>();
    const writeSent = Promise.withResolvers<void>();
    const session = setup("mine", async () => {
      writeSent.resolve();
      return pending.promise;
    });
    const writing = session.writer.write("mine", session.live);
    await writeSent.promise;

    session.writer.check("sha-disk");
    expect(session.reads).toEqual([]);
    pending.resolve({ ok: true, revision: "rev-write" });
    await writing;
    await session.readRequested;

    expect(session.reads).toEqual([{ id: "note" }]);
  });
});
