import { MetaspaceDecoder, MetaspacePreTokenizer, Tokenizer } from "../src";

// Expected pieces come from Python `tokenizers` 0.23.3.
describe("MetaspacePreTokenizer", () => {
  test.each([
    ["false", { split: false }, ["▁Hi▁▁Hello"]],
    ["true", { split: true }, ["▁Hi", "▁", "▁Hello"]],
    ["omitted", {}, ["▁Hi", "▁", "▁Hello"]],
  ])("split: %s", (_, config, expected) => {
    const preTokenizer = new MetaspacePreTokenizer({ type: "Metaspace", ...config });
    expect(preTokenizer.pre_tokenize_text("Hi  Hello")).toEqual(expected);
  });

  test("accepts an astral replacement character", () => {
    const preTokenizer = new MetaspacePreTokenizer({ type: "Metaspace", replacement: "𐐀" });
    expect(preTokenizer.pre_tokenize_text("a b  c")).toEqual(["𐐀a", "𐐀b", "𐐀", "𐐀c"]);
  });

  test("uses a replacement set after construction", () => {
    const preTokenizer = new MetaspacePreTokenizer({ type: "Metaspace" });
    preTokenizer.replacement = "_";
    expect(preTokenizer.pre_tokenize_text("a b")).toEqual(["_a", "_b"]);
  });

  describe.each([
    ["an empty string", ""],
    ["two characters", "aa"],
    ["a character with a combining mark", "e\u0301"],
    ["a lone high surrogate", "\uD801"],
    ["a lone low surrogate", "\uDC00"],
    ["a number", JSON.parse("1")],
  ])("rejects %s as the replacement", (_, replacement) => {
    const message = "Metaspace replacement must be a single character";

    test("in the config", () => {
      expect(() => new MetaspacePreTokenizer({ type: "Metaspace", replacement })).toThrow(message);
    });

    test("after construction", () => {
      const preTokenizer = new MetaspacePreTokenizer({ type: "Metaspace" });
      expect(() => {
        preTokenizer.replacement = replacement;
      }).toThrow(message);
      expect(preTokenizer.pre_tokenize_text("Hi  Hello")).toEqual(["▁Hi", "▁", "▁Hello"]);
    });
  });
});

describe("MetaspaceDecoder", () => {
  describe.each(["always", "first", "never"] as const)("prepend_scheme %s", (prepend_scheme) => {
    const decoder = new MetaspaceDecoder({ type: "Metaspace", prepend_scheme });

    test.each([
      [["▁hello"], "hello", " hello"],
      [["▁▁hello"], "hello", "  hello"],
      [["a▁b"], "ab", "a b"],
      [[" hello"], " hello", " hello"],
      [["▁a▁b", "▁c"], "ab c", " a b c"],
      [["hello", "▁world"], "hello world", "hello world"],
    ] as const)("decodes %j", (tokens, prepended, never) => {
      expect(decoder.decode([...tokens])).toBe(prepend_scheme === "never" ? never : prepended);
    });

    test("applies the scheme only to the first retained token when streaming", () => {
      const tokenizer = new Tokenizer(
        {
          model: { type: "Legacy", vocab: { "▁a▁b": 0, "▁c": 1 } },
          decoder: { type: "Metaspace", prepend_scheme },
          added_tokens: [{ id: 2, content: "<s>", special: true }],
          normalizer: null,
          pre_tokenizer: null,
          post_processor: null,
        },
        {},
      );
      const options = { skip_special_tokens: true };
      const expected = prepend_scheme === "never" ? " a b c" : "ab c";
      const stream = tokenizer.decode_stream(options)!;
      expect(stream.step(2) + stream.step(0) + stream.step(1) + stream.finish()).toBe(expected);
      expect(tokenizer.decode([2, 0, 1], options)).toBe(expected);
    });
  });

  test("only removes replacement characters in the first token by default", () => {
    const decoder = new MetaspaceDecoder({ type: "Metaspace", replacement: "𐐀" });
    expect(decoder.decode_chain([" 𐐀a𐐀b", "𐐀c"])).toEqual([" ab", " c"]);
  });
});
