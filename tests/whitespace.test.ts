import { BertPreTokenizer, ByteLevelPreTokenizer, Tokenizer, WhitespaceSplitPreTokenizer } from "../src";
import { PYTHON_WHITESPACE } from "../src/utils/core";

// Python tokenizers 0.23.3 and 1.0.0 agree. Run without a normalizer since
// BERT's clean_text removes both U+0085 and U+FEFF before pre-tokenization.
describe.each([
  ["WhitespaceSplit", new WhitespaceSplitPreTokenizer(), ["a!", "b"]],
  ["BertPreTokenizer", new BertPreTokenizer(), ["a", "!", "b"]],
] as const)("%s", (_, preTokenizer, punctuation) => {
  test.each([
    ["a\ufeffb\u0085c d", ["a\ufeffb", "c", "d"]],
    ["x \u0085y", ["x", "y"]],
    ["\ufeffab", ["\ufeffab"]],
    ["ab\ufeff", ["ab\ufeff"]],
    ["x \ufeffy", ["x", "\ufeffy"]],
    ["a!\u0085b", punctuation],
    ["\u0085\u0085", []],
  ] as const)("splits %j", (text, expected) => {
    expect(preTokenizer.pre_tokenize_text(text)).toEqual(expected);
  });

  test("recognizes all Unicode White_Space characters", () => {
    const spaces = "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";
    expect(preTokenizer.pre_tokenize_text("a" + spaces + "b")).toEqual(["a", "b"]);
  });

  test("keeps control separators and zero-width characters", () => {
    const text = "a\u001c\u001d\u001e\u001f\u200b\u2060\ufeffb";
    expect(preTokenizer.pre_tokenize_text(text)).toEqual([text]);
  });
});

describe("ByteLevel whitespace", () => {
  const byteLevel = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false });
  const space = "Ġ";
  const nel = "Âħ";
  const bom = "ï»¿";

  test.each([
    ["a\ufeffb\u0085c d", ["a", bom, "b", nel, "c", space + "d"]],
    ["\ufeffab", [bom, "ab"]],
    // A whitespace run before text gives up its last character. At EOF it stays intact.
    ["x \u0085y", ["x", space, nel, "y"]],
    ["x \u0085", ["x", space + nel]],
    ["x \ufeffy", ["x", space + bom, "y"]],
  ] as const)("splits %j", (text, expected) => {
    expect(byteLevel.pre_tokenize_text(text)).toEqual(expected);
  });

  test("only an ASCII space suppresses the added prefix", () => {
    const prefixed = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: true });
    expect(prefixed.pre_tokenize_text(" y")).toEqual([space + "y"]);
    expect(prefixed.pre_tokenize_text("\u0085y")).toEqual([space, nel, "y"]);
    expect(prefixed.pre_tokenize_text("\ufeffy")).toEqual([space + bom, "y"]);
  });

  test("keeps the entire input together with use_regex disabled", () => {
    const unsplit = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false, use_regex: false });
    expect(unsplit.pre_tokenize_text("x \u0085y")).toEqual(["x" + space + nel + "y"]);
  });
});

describe("Metaspace with remove_space in tokenizer_config.json", () => {
  const tokenizer = new Tokenizer(
    {
      model: {
        type: "Unigram",
        unk_id: 0,
        vocab: [
          ["<unk>", 0],
          ["▁a", -1],
          ["\u00a0", -1],
          ["b", -1],
          ["▁b", -1],
          ["▁", -1],
          ["a", -1],
          ["\t", -1],
        ],
      },
      pre_tokenizer: { type: "Metaspace", replacement: "▁", prepend_scheme: "always" },
      normalizer: null,
      post_processor: null,
      decoder: null,
      added_tokens: [],
    },
    { remove_space: true },
  );

  test.each([
    ["a b", [1, 4]],
    ["a\u00a0b", [1, 2, 3]],
    ["a  b", [1, 5, 4]],
    ["a\tb", [1, 7, 3]],
    ["a ", [1, 5]],
  ] as const)("leaves whitespace handling to Metaspace for %j", (text, ids) => {
    expect(tokenizer.encode(text).ids).toEqual(ids);
  });
});

describe("Legacy Transformers whitespace", () => {
  test("a configured normalizer receives the original whitespace", () => {
    const tokenizer = new Tokenizer(
      {
        model: { type: "BPE", vocab: { a: 0, b: 1, _: 2, " ": 3 }, merges: [] },
        normalizer: { type: "Replace", pattern: { String: "\u00a0" }, content: "_" },
        pre_tokenizer: null,
        post_processor: null,
        decoder: null,
        added_tokens: [],
      },
      { remove_space: true },
    );
    expect(tokenizer.encode("a\u00a0b").ids).toEqual([0, 2, 1]);
  });

  // Python str.split() and str.strip() also recognize U+001C through U+001F.
  const tokenizer = new Tokenizer(
    {
      model: { type: "Legacy", vocab: { "a b": 0, "a\ufeffb": 1, hello: 2, "\ufeffhello\ufeff": 3 } },
      normalizer: null,
      pre_tokenizer: null,
      post_processor: null,
      decoder: null,
      added_tokens: [],
    },
    { remove_space: true },
  );

  test.each([
    ["a\ufeffb", "a\ufeffb"],
    ["a\u0085b", "a b"],
    ["a\u001c\u001d\u001e\u001fb", "a b"],
    ["\ufeffhello\ufeff", "\ufeffhello\ufeff"],
    ["\u0085hello\u0085", "hello"],
    ["a   b", "a b"],
    [" \t\u0085\u001c ", ""],
  ])("remove_space on %j", (text, expected) => {
    expect(tokenizer.tokenize(text)).toEqual(expected ? [expected] : []);
  });

  const suffixTokenizer = new Tokenizer(
    {
      model: { type: "BPE", vocab: { "\u0085": 0, "\ufeff": 1, "a</w>": 2, "\u001c": 3, b: 4 }, merges: [], end_of_word_suffix: "</w>" },
      normalizer: null,
      pre_tokenizer: null,
      post_processor: null,
      decoder: { type: "Fuse" },
      added_tokens: [],
    },
    {},
  );

  test.each([
    [true, [0, 2, 3], "a"],
    [true, [1, 2, 1], "\ufeffa \ufeff"],
    [true, [0, 2, 3, 0, 4, 0], "a \u001c\u0085b"],
    [true, [3, 0], ""],
    [false, [0, 2, 3], "\u0085a \u001c"],
  ] as const)("end-of-word suffix cleanup with skip_special_tokens=%s on %j", (skip_special_tokens, ids, expected) => {
    const options = { skip_special_tokens, clean_up_tokenization_spaces: false };
    const stream = suffixTokenizer.decode_stream(options)!;
    const decoded = suffixTokenizer.decode([...ids], options);
    const streamed = ids.map((id) => stream.step(id)).join("") + stream.finish();
    expect(decoded).toBe(expected);
    expect(streamed).toBe(expected);
  });

  test("does not rescan pending whitespace on each decode step", () => {
    const stream = suffixTokenizer.decode_stream({ skip_special_tokens: true, clean_up_tokenization_spaces: false })!;
    expect(stream.step(4)).toBe("b");
    const length = 512;
    const checks = import.meta.jest.spyOn(PYTHON_WHITESPACE, "test");
    try {
      let emitted = "";
      for (let i = 0; i < length; ++i) emitted += stream.step(0);
      expect(emitted).toBe("");
      expect(checks).toHaveBeenCalledTimes(length);
    } finally {
      checks.mockRestore();
    }
    expect(stream.step(4)).toBe("\u0085".repeat(length) + "b");
    expect(stream.finish()).toBe("");
  });
});
