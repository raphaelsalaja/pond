import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLibraryLock, unlockLibrary } from "./library-key";
import type { LibraryKey } from "./library-key";
import {
  NoteEnvelopeError,
  openNote,
  parseSealedNote,
  sealNote,
  serializeSealedNote,
} from "./note-envelope";
import type { SealedNote } from "./note-envelope";

const BODY =
  "# Harbor Notes\n\nThe ferry leaves at 7:40. Café receipts are in the blue folder.\n";

/** A Library locked by an earlier build. Every later Pond must still open it. */
const FIXTURE = join(
  __dirname,
  "../../../../test/fixtures/note-lock/Locked.pond",
);
const FIXTURE_NOTE = "01JZ8Q4N3W5K9V2T7R6Y1M0XHB";
const FIXTURE_PASSWORD = "harbor lantern 1973";

let parent: string;
let key: LibraryKey;

beforeAll(async () => {
  parent = await mkdtemp(join(tmpdir(), "pond-note-envelope-"));
  await mkdir(join(parent, "Journal.pond"));
  key = await createLibraryLock(
    join(parent, "Journal.pond"),
    "harbor lantern",
    {
      N: 2 ** 14,
      r: 8,
      p: 1,
    },
  );
});

afterAll(async () => {
  key.close();
  await rm(parent, { recursive: true, force: true });
});

function flip(text: string): string {
  return (text.startsWith("A") ? "B" : "A") + text.slice(1);
}

/** The envelope problem `run` throws, or null when it returns. */
function problemOf(run: () => void): string | null {
  try {
    run();
  } catch (error) {
    if (error instanceof NoteEnvelopeError) return error.problem;
    throw error;
  }
  return null;
}

function expectProblem(run: () => void, problem: string): void {
  expect(problemOf(run)).toBe(problem);
}

describe("sealNote and openNote", () => {
  it("round-trips a Note body through its file text", () => {
    const sealed = sealNote(key, "note-1", BODY);
    const text = serializeSealedNote(sealed);

    expect(text).not.toContain("Harbor");
    expect(text).not.toContain("ferry");
    expect(openNote(key, "note-1", parseSealedNote(text))).toBe(BODY);
  });

  it("round-trips an empty body", () => {
    expect(openNote(key, "note-1", sealNote(key, "note-1", ""))).toBe("");
  });

  it("uses a fresh content key and nonce for each new Note", () => {
    const first = sealNote(key, "note-1", BODY);
    const second = sealNote(key, "note-1", BODY);

    expect(second.contentKey).not.toEqual(first.contentKey);
    expect(second.body.ciphertext).not.toBe(first.body.ciphertext);
  });

  it("keeps a Note's content key across edits, so earlier versions still open", () => {
    const first = sealNote(key, "note-1", "Draft one.");
    const second = sealNote(key, "note-1", "Draft two.", first);

    expect(second.contentKey).toEqual(first.contentKey);
    expect(second.body.nonce).not.toBe(first.body.nonce);
    expect(openNote(key, "note-1", first)).toBe("Draft one.");
    expect(openNote(key, "note-1", second)).toBe("Draft two.");
  });
});

describe("tampering", () => {
  let sealed: SealedNote;

  beforeAll(() => {
    sealed = sealNote(key, "note-1", BODY);
  });

  it("rejects a changed body", () => {
    expectProblem(
      () =>
        openNote(key, "note-1", {
          ...sealed,
          body: { ...sealed.body, ciphertext: flip(sealed.body.ciphertext) },
        }),
      "damaged",
    );
  });

  it("rejects a changed nonce", () => {
    expectProblem(
      () =>
        openNote(key, "note-1", {
          ...sealed,
          body: { ...sealed.body, nonce: flip(sealed.body.nonce) },
        }),
      "damaged",
    );
  });

  it("rejects a changed content key", () => {
    expectProblem(
      () =>
        openNote(key, "note-1", {
          ...sealed,
          contentKey: {
            ...sealed.contentKey,
            wrapped: flip(sealed.contentKey.wrapped),
          },
        }),
      "damaged",
    );
  });

  it("rejects a body cut short", () => {
    expectProblem(
      () =>
        openNote(key, "note-1", {
          ...sealed,
          body: {
            ...sealed.body,
            ciphertext: sealed.body.ciphertext.slice(0, 10),
          },
        }),
      "damaged",
    );
  });

  it("rejects an envelope copied onto another Note", () => {
    expectProblem(() => openNote(key, "note-2", sealed), "damaged");
  });

  it("rejects a body swapped in from another Note", () => {
    const other = sealNote(key, "note-2", "Another Note.");
    expectProblem(
      () => openNote(key, "note-1", { ...sealed, body: other.body }),
      "damaged",
    );
  });

  it("names an envelope from another Library", async () => {
    await mkdir(join(parent, "Other.pond"));
    const other = await createLibraryLock(join(parent, "Other.pond"), "other", {
      N: 2 ** 14,
      r: 8,
      p: 1,
    });
    const foreign = sealNote(other, "note-1", BODY);
    other.close();

    expectProblem(() => openNote(key, "note-1", foreign), "other-library");
  });

  it("refuses to reuse a content key from another Note's envelope", () => {
    expectProblem(() => sealNote(key, "note-2", BODY, sealed), "damaged");
  });
});

describe("parseSealedNote", () => {
  it("explains damaged and newer files", () => {
    expectProblem(() => parseSealedNote("{not json"), "damaged");
    expectProblem(() => parseSealedNote('{"version":1}'), "damaged");
    expectProblem(
      () => parseSealedNote(JSON.stringify({ version: 2, anything: true })),
      "newer",
    );
  });
});

describe("format version 1 fixture", () => {
  it("opens a Library locked by an earlier build, with the default scrypt cost", async () => {
    const fixtureKey = await unlockLibrary(FIXTURE, FIXTURE_PASSWORD);
    const sealed = parseSealedNote(
      await readFile(
        join(FIXTURE, "items", FIXTURE_NOTE, "note.locked.json"),
        "utf8",
      ),
    );

    expect(openNote(fixtureKey, FIXTURE_NOTE, sealed)).toBe(BODY);
    fixtureKey.close();
  });
});
