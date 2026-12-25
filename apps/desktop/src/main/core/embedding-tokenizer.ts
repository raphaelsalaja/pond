import Database from "better-sqlite3";

/**
 * The embedding model's tokenizer as a small SQLite file. Its tokenizer.json holds half a million
 * merges, which costs over a hundred megabytes as JavaScript objects, so SQLite reads the JSON once
 * and then looks up only the merges a text needs.
 */
const SCHEMA = `
  CREATE TABLE token (text TEXT PRIMARY KEY, id INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE added (text TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE merge (
    left_id INTEGER NOT NULL,
    right_id INTEGER NOT NULL,
    rank INTEGER NOT NULL,
    id INTEGER NOT NULL,
    PRIMARY KEY (left_id, right_id)
  ) WITHOUT ROWID;
`;

/** Turns the model's tokenizer.json into the SQLite file `openTokenizer` reads. */
export function compileTokenizer(json: Buffer): Buffer {
  const db = new Database(":memory:");
  try {
    db.exec(SCHEMA);
    db.prepare(
      `INSERT INTO token
       SELECT key, value FROM json_each(CAST(? AS TEXT), '$.model.vocab')`,
    ).run(json);
    db.prepare(
      `INSERT INTO added
       SELECT value ->> 'content' FROM json_each(CAST(? AS TEXT), '$.added_tokens')`,
    ).run(json);
    db.prepare(
      `INSERT INTO merge
       SELECT l.id, r.id, pair.key, merged.id
       FROM json_each(CAST(? AS TEXT), '$.model.merges') pair
       JOIN token l ON l.text = pair.value ->> 0
       JOIN token r ON r.text = pair.value ->> 1
       JOIN token merged ON merged.text = l.text || r.text`,
    ).run(json);
    return db.serialize();
  } finally {
    db.close();
  }
}

export interface EmbeddingTokenizer {
  /** Token ids with the start and end tokens around them, as the model was trained. */
  encode(text: string): Array<number>;
  close(): void;
}

/** A merge waits as one number, its rank then its position, so the lowest number runs first. */
const RANK_UNIT = 2 ** 32;
const UNKNOWN = -1;

interface Merge {
  rank: number;
  id: number;
}

export function openTokenizer(file: string | Buffer): EmbeddingTokenizer {
  const db = new Database(file, { readonly: true });
  try {
    return readTokenizer(db);
  } catch (cause) {
    /** Windows can't delete an open file, so a damaged one left open could never be replaced. */
    db.close();
    throw cause;
  }
}

function readTokenizer(db: Database.Database): EmbeddingTokenizer {
  const tokenRow = db.prepare<[string], { id: number }>(
    "SELECT id FROM token WHERE text = ?",
  );
  const mergeRow = db.prepare<[number, number], Merge>(
    "SELECT rank, id FROM merge WHERE left_id = ? AND right_id = ?",
  );
  /** Longest first, so a token that starts with another one wins. */
  const added = db
    .prepare<[], { text: string }>(
      "SELECT text FROM added ORDER BY length(text) DESC",
    )
    .all()
    .map(({ text }) => text);
  const addedPattern = new RegExp(
    `(${added.map((text) => RegExp.escape(text)).join("|")})`,
  );
  const encoder = new TextEncoder();

  function idOf(token: string): number {
    const row = tokenRow.get(token);
    if (!row) throw new Error(`[embedding-gemma] no token "${token}"`);
    return row.id;
  }

  function appendWords(text: string, out: Array<number>): void {
    const characters = Array.from(text);
    /** One slot for each character: a merge keeps the left slot and empties the right one. */
    const ids: Array<number | null> = characters.map((character) =>
      /** SQLite would read half of a broken emoji as the replacement character, which has a token. */
      character.isWellFormed()
        ? (tokenRow.get(character)?.id ?? UNKNOWN)
        : UNKNOWN,
    );
    /** The merge each slot can make with its right neighbour now. */
    const merges: Array<Merge | undefined> = [];
    const waiting: Array<number> = [];

    function neighbour(position: number, step: 1 | -1): number {
      let index = position + step;
      while (ids[index] === null) index += step;
      return index;
    }

    function enqueue(position: number): void {
      const merge = mergeRow.get(
        ids[position] ?? UNKNOWN,
        ids[neighbour(position, 1)] ?? UNKNOWN,
      );
      merges[position] = merge;
      if (merge) pushLowest(waiting, merge.rank * RANK_UNIT + position);
    }

    for (const position of ids.keys()) enqueue(position);
    for (
      let next = popLowest(waiting);
      next !== undefined;
      next = popLowest(waiting)
    ) {
      const position = next % RANK_UNIT;
      const merge = merges[position];
      /** An earlier merge may have changed either side since this one was queued. */
      if (merge?.rank !== Math.floor(next / RANK_UNIT)) continue;
      const right = neighbour(position, 1);
      ids[position] = merge.id;
      ids[right] = null;
      merges[right] = undefined;
      const left = neighbour(position, -1);
      if (left >= 0) enqueue(left);
      enqueue(position);
    }

    for (const [index, id] of ids.entries()) {
      if (id === UNKNOWN) {
        for (const byte of encoder.encode(characters[index])) {
          const hex = byte.toString(16).toUpperCase().padStart(2, "0");
          out.push(idOf(`<0x${hex}>`));
        }
      } else if (id !== null) out.push(id);
    }
  }

  const start = idOf("<bos>");
  const end = idOf("<eos>");
  return {
    /** One transaction for each text, or SQLite would lock the file again for every lookup. */
    encode: db.transaction((text: string) => {
      const ids = [start];
      /** Splitting on a captured pattern puts the added tokens at the odd places. */
      for (const [index, part] of text.split(addedPattern).entries()) {
        if (index % 2) ids.push(idOf(part));
        else appendWords(part.replaceAll(" ", "▁"), ids);
      }
      ids.push(end);
      return ids;
    }),
    close: () => {
      db.close();
    },
  };
}

/** A binary heap: scanning for the lowest number instead would freeze Pond on a long text. */
function pushLowest(heap: Array<number>, value: number): void {
  let index = heap.length;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    const above = heap[parent] ?? 0;
    if (above <= value) break;
    heap[index] = above;
    index = parent;
  }
  heap[index] = value;
}

function popLowest(heap: Array<number>): number | undefined {
  const lowest = heap[0];
  const value = heap.pop();
  if (value === undefined || heap.length === 0) return lowest;
  let index = 0;
  for (;;) {
    let child = 2 * index + 1;
    if ((heap[child + 1] ?? Infinity) < (heap[child] ?? Infinity)) child += 1;
    const below = heap[child] ?? Infinity;
    if (below >= value) break;
    heap[index] = below;
    index = child;
  }
  heap[index] = value;
  return lowest;
}
