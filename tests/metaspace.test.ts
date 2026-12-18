import { MetaspacePreTokenizer } from "../src";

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
