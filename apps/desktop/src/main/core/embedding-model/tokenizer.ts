import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * The embedding model's tokenizer as one flat buffer. Its tokenizer.json holds half a million
 * merges as strings, which costs hundreds of megabytes once parsed into objects and maps, so it is
 * compiled once into sorted integer tables that are searched in place.
 *
 * Layout, in 32-bit words: a SHA-256 of all that follows, the header, then `leftStart[vocab + 1]`,
 * `right`, `rank` and `product` for each merge (sorted by left, then right), `codePoint` and
 * `codePointId` for each single-character token, `byteId[256]`, and the added tokens as JSON bytes.
 */
export const COMPACT_TOKENIZER_VERSION = 1;
const DIGEST_WORDS = 8;
const HEADER_WORDS = 6;
const WORD_BYTES = Uint32Array.BYTES_PER_ELEMENT;
const BYTE_TOKENS = 256;
/** Merge priority is rank, then position, packed into one number; texts are far shorter than this. */
const RANK_UNIT = 2 ** 32;
const NO_TOKEN = -1;
const MERGED_AWAY = -2;

const TokenizerJsonSchema = z.object({
  added_tokens: z.array(
    z.object({
      content: z.string(),
      id: z.number().int(),
      lstrip: z.literal(false),
      rstrip: z.literal(false),
      single_word: z.literal(false),
      normalized: z.literal(false),
    }),
  ),
  model: z.object({
    type: z.literal("BPE"),
    byte_fallback: z.literal(true),
    vocab: z.record(z.string(), z.number().int()),
    merges: z.array(z.tuple([z.string(), z.string()])),
  }),
});
const AddedTokensSchema = z.array(z.tuple([z.string(), z.number().int()]));

function digestOf(bytes: Uint8Array): Buffer {
  return createHash("sha256")
    .update(bytes.subarray(DIGEST_WORDS * WORD_BYTES))
    .digest();
}

/** Turns the text of the model's tokenizer.json into the compact buffer. */
export function compileTokenizer(json: string): Uint8Array {
  const { model, added_tokens: addedTokens } = TokenizerJsonSchema.parse(
    JSON.parse(json),
  );
  const vocab = new Map(Object.entries(model.vocab));
  const { merges } = model;

  function idOf(token: string): number {
    const id = vocab.get(token);
    if (id === undefined) {
      throw new Error(`[embedding-gemma] tokenizer has no token "${token}"`);
    }
    return id;
  }

  const lefts = Uint32Array.from(merges, ([left]) => idOf(left));
  const rights = Uint32Array.from(merges, ([, right]) => idOf(right));
  const order = Uint32Array.from(merges.keys()).sort(
    (a, b) =>
      (lefts[a] ?? 0) - (lefts[b] ?? 0) || (rights[a] ?? 0) - (rights[b] ?? 0),
  );
  const singles = vocab
    .entries()
    .filter(([token]) => token.length <= 2 && Array.from(token).length === 1)
    .map(([token, id]) => ({ codePoint: token.codePointAt(0) ?? 0, id }))
    .toArray()
    .sort((a, b) => a.codePoint - b.codePoint);
  const added = new TextEncoder().encode(
    JSON.stringify(addedTokens.map(({ content, id }) => [content, id])),
  );

  const leftStart = new Uint32Array(vocab.size + 1);
  for (const left of lefts)
    leftStart[left + 1] = (leftStart[left + 1] ?? 0) + 1;
  for (let id = 0; id < vocab.size; id++) {
    leftStart[id + 1] = (leftStart[id + 1] ?? 0) + (leftStart[id] ?? 0);
  }

  const tables = [
    Uint32Array.of(
      vocab.size,
      merges.length,
      singles.length,
      idOf("<bos>"),
      idOf("<eos>"),
      added.length,
    ),
    leftStart,
    order.map((merge) => rights[merge] ?? 0),
    order,
    order.map((merge) => idOf((merges[merge] ?? []).join(""))),
    Uint32Array.from(singles, ({ codePoint }) => codePoint),
    Uint32Array.from(singles, ({ id }) => id),
    Uint32Array.from({ length: BYTE_TOKENS }, (_, byte) =>
      idOf(`<0x${byte.toString(16).toUpperCase().padStart(2, "0")}>`),
    ),
  ];
  const words = tables.reduce(
    (total, table) => total + table.length,
    DIGEST_WORDS,
  );
  const buffer = new ArrayBuffer(
    (words + Math.ceil(added.length / WORD_BYTES)) * WORD_BYTES,
  );
  const target = new Uint32Array(buffer);
  let offset = DIGEST_WORDS;
  for (const table of tables) {
    target.set(table, offset);
    offset += table.length;
  }
  const bytes = new Uint8Array(buffer);
  bytes.set(added, offset * WORD_BYTES);
  bytes.set(digestOf(bytes));
  return bytes;
}

export interface CompactTokenizer {
  /** Token ids with the start and end tokens around them, as the model was trained. */
  encode(text: string): Array<number>;
}

/** First index in `[from, to)` whose value is not below `wanted`. */
function lowerBound(
  values: Uint32Array,
  from: number,
  to: number,
  wanted: number,
): number {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((values[middle] ?? 0) < wanted) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Merges waiting to run, lowest priority number first. */
class MergeQueue {
  private readonly priorities: Array<number> = [];
  private readonly merges: Array<number> = [];

  push(priority: number, merge: number): void {
    let index = this.priorities.push(priority) - 1;
    this.merges.push(merge);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.before(index, parent)) return;
      this.swap(index, parent);
      index = parent;
    }
  }

  pop(): { priority: number; merge: number } | null {
    const last = this.priorities.length - 1;
    if (last < 0) return null;
    this.swap(0, last);
    const priority = this.priorities.pop() ?? 0;
    const merge = this.merges.pop() ?? 0;
    let index = 0;
    for (;;) {
      let child = 2 * index + 1;
      if (child >= last) break;
      if (child + 1 < last && this.before(child + 1, child)) child += 1;
      if (!this.before(child, index)) break;
      this.swap(child, index);
      index = child;
    }
    return { priority, merge };
  }

  private before(a: number, b: number): boolean {
    return (this.priorities[a] ?? 0) < (this.priorities[b] ?? 0);
  }

  private swap(a: number, b: number): void {
    for (const values of [this.priorities, this.merges]) {
      const held = values[a] ?? 0;
      values[a] = values[b] ?? 0;
      values[b] = held;
    }
  }
}

/** Null when the bytes are not whole: wrong tokens would give wrong vectors without any error. */
export function openTokenizer(bytes: Uint8Array): CompactTokenizer | null {
  const digest = bytes.subarray(0, DIGEST_WORDS * WORD_BYTES);
  if (!digestOf(bytes).equals(digest)) return null;

  /** A copy, because a file read into memory may not start on a whole word. */
  const { buffer } = new Uint8Array(bytes);
  let offset = DIGEST_WORDS * WORD_BYTES;
  function take(length: number): Uint32Array {
    const table = new Uint32Array(buffer, offset, length);
    offset += length * WORD_BYTES;
    return table;
  }
  const [
    vocabSize = 0,
    mergeCount = 0,
    singleCount = 0,
    bosId = 0,
    eosId = 0,
    addedBytes = 0,
  ] = take(HEADER_WORDS);
  const leftStart = take(vocabSize + 1);
  const right = take(mergeCount);
  const rank = take(mergeCount);
  const product = take(mergeCount);
  const codePoint = take(singleCount);
  const codePointId = take(singleCount);
  const byteId = take(BYTE_TOKENS);
  const added = new Map(
    AddedTokensSchema.parse(
      JSON.parse(
        new TextDecoder().decode(new Uint8Array(buffer, offset, addedBytes)),
      ),
    ),
  );
  /** Longest first, so a token that starts with another one wins. */
  const addedPattern = new RegExp(
    `(${[...added.keys()]
      .sort((a, b) => b.length - a.length)
      .map((token) => token.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`))
      .join("|")})`,
  );
  const encoder = new TextEncoder();

  function singleId(character: string): number {
    const wanted = character.codePointAt(0) ?? 0;
    const index = lowerBound(codePoint, 0, singleCount, wanted);
    return codePoint[index] === wanted
      ? (codePointId[index] ?? NO_TOKEN)
      : NO_TOKEN;
  }

  function mergeFor(leftId: number, rightId: number): number {
    if (leftId < 0 || rightId < 0) return NO_TOKEN;
    const end = leftStart[leftId + 1] ?? 0;
    const index = lowerBound(right, leftStart[leftId] ?? 0, end, rightId);
    return index < end && right[index] === rightId ? index : NO_TOKEN;
  }

  function appendWords(text: string, out: Array<number>): void {
    const characters = Array.from(text);
    const ids = Int32Array.from(characters, singleId);
    /** A linked list of the pieces left: a merge keeps the left piece and unlinks the right one. */
    const next = Int32Array.from(ids.keys(), (index) =>
      index + 1 < ids.length ? index + 1 : -1,
    );
    const previous = Int32Array.from(ids.keys(), (index) => index - 1);
    const queue = new MergeQueue();

    function enqueue(position: number): void {
      const following = next[position] ?? -1;
      if (following < 0) return;
      const merge = mergeFor(ids[position] ?? -1, ids[following] ?? -1);
      if (merge < 0) return;
      queue.push((rank[merge] ?? 0) * RANK_UNIT + position, merge);
    }

    for (const position of ids.keys()) enqueue(position);
    for (let item = queue.pop(); item; item = queue.pop()) {
      const position = item.priority % RANK_UNIT;
      const following = next[position] ?? -1;
      /** An earlier merge may have changed either side since this one was queued. */
      if (
        following < 0 ||
        mergeFor(ids[position] ?? -1, ids[following] ?? -1) !== item.merge
      ) {
        continue;
      }
      ids[position] = product[item.merge] ?? 0;
      ids[following] = MERGED_AWAY;
      const after = next[following] ?? -1;
      next[position] = after;
      if (after >= 0) previous[after] = position;
      const before = previous[position] ?? -1;
      if (before >= 0) enqueue(before);
      enqueue(position);
    }

    for (const [index, id] of ids.entries()) {
      if (id >= 0) out.push(id);
      else if (id === NO_TOKEN) {
        for (const byte of encoder.encode(characters[index])) {
          out.push(byteId[byte] ?? 0);
        }
      }
    }
  }

  return {
    encode(text) {
      const ids = [bosId];
      for (const part of text.split(addedPattern)) {
        if (!part) continue;
        const id = added.get(part);
        if (id === undefined) appendWords(part.replaceAll(" ", "▁"), ids);
        else ids.push(id);
      }
      ids.push(eosId);
      return ids;
    },
  };
}
