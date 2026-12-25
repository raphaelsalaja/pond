export const ADDED = ["<bos>", "<eos>", "<|image>", "<|image|>", "<image|>"];
export const LETTERS = ["a", "b", "c", "▁", "é", "漢", "👩", "\n"];
/** Overlapping merges, so the order they run in decides the pieces. */
export const MERGES: Array<[string, string]> = [
  ["a", "b"],
  ["b", "c"],
  ["▁", "a"],
  ["ab", "c"],
  ["a", "bc"],
  ["▁a", "b"],
  ["c", "c"],
  ["abc", "abc"],
  ["▁", "▁"],
  ["é", "漢"],
  ["cc", "c"],
  ["👩", "a"],
];

const special = (token: string) => ({
  SpecialToken: { id: token, type_id: 0 },
});

/** The same shape as the embedding model's tokenizer.json, with a vocabulary small enough to read. */
export function tokenizerJson() {
  const tokens = [
    ...ADDED,
    ...Array.from(
      { length: 256 },
      (_, byte) => `<0x${byte.toString(16).toUpperCase().padStart(2, "0")}>`,
    ),
    ...LETTERS,
    ...MERGES.map(([left, right]) => left + right),
  ];
  const vocab = Object.fromEntries(
    [...new Set(tokens)].map((token, id) => [token, id]),
  );
  return {
    version: "1.0",
    truncation: null,
    padding: null,
    added_tokens: ADDED.map((content, id) => ({
      id,
      content,
      single_word: false,
      lstrip: false,
      rstrip: false,
      normalized: false,
      special: true,
    })),
    normalizer: { type: "Replace", pattern: { String: " " }, content: "▁" },
    pre_tokenizer: {
      type: "Split",
      pattern: { String: " " },
      behavior: "MergedWithPrevious",
      invert: false,
    },
    post_processor: {
      type: "TemplateProcessing",
      single: [
        special("<bos>"),
        { Sequence: { id: "A", type_id: 0 } },
        special("<eos>"),
      ],
      pair: [],
      special_tokens: {
        "<bos>": { id: "<bos>", ids: [0], tokens: ["<bos>"] },
        "<eos>": { id: "<eos>", ids: [1], tokens: ["<eos>"] },
      },
    },
    decoder: { type: "Fuse" },
    model: {
      type: "BPE",
      dropout: null,
      unk_token: null,
      continuing_subword_prefix: null,
      end_of_word_suffix: null,
      fuse_unk: true,
      byte_fallback: true,
      ignore_merges: false,
      vocab,
      merges: MERGES,
    },
  };
}
